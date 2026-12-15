"use client";

import { useState } from "react";
import {
  ButtonLink,
  EmptyState,
  Icon,
  IconButtonLink,
  Pagination,
  SelectField,
  Table,
  type TableColumn,
  type TableRowData,
} from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import { InstitutionLogoTile } from "@/components/institution/institution-logo-tile";
import { countdownLabelOf, daysFromToday, isNearDeadline } from "./dashboard-dates";

export type DashboardRegistrationRow = {
  id: string;
  kind: "individual" | "team";
  competitionTitle: string;
  // The cabang of the registration, or the team name of a team registration.
  subtitle: string | null;
  // Kapten or Anggota on a team registration.
  teamRole: string | null;
  cancelled: boolean;
  // The next date of the registration that has not passed, as an ISO string.
  nextDate: string | null;
  // Where the row's arrow leads, and the Karya tab of the registration's page.
  openHref: string;
  submissionHref: string;
  submissionOpen: boolean;
  logoUrl: string | null;
  // The newest thing that happened to the registration, as an ISO date with its label.
  activity: { label: string; at: string } | null;
  // The registration has a notice its owner has not opened yet (DEC-0346).
  isNew: boolean;
};

type KindFilter = "all" | "individual" | "team";
type SortDirection = "ascending" | "descending";

const PAGE_SIZE_OPTIONS = [5, 10, 20, 50];
const DEFAULT_PAGE_SIZE = 10;

const KIND_FILTERS: { id: KindFilter; label: string }[] = [
  { id: "all", label: "Semua" },
  { id: "individual", label: "Individu" },
  { id: "team", label: "Tim" },
];

const matchesKind = (row: DashboardRegistrationRow, filter: KindFilter): boolean =>
  filter === "all" || row.kind === filter;

// Rows with no date go last in both directions.
const compareByDate =
  (direction: SortDirection) =>
  (first: DashboardRegistrationRow, second: DashboardRegistrationRow): number => {
    if (first.nextDate === null && second.nextDate === null) return 0;
    if (first.nextDate === null) return 1;
    if (second.nextDate === null) return -1;
    const difference = Date.parse(first.nextDate) - Date.parse(second.nextDate);
    return direction === "ascending" ? difference : -difference;
  };

// Rows with news come first, then the rest, each group in the chosen date order.
const newsFirstByDate =
  (direction: SortDirection) =>
  (first: DashboardRegistrationRow, second: DashboardRegistrationRow): number => {
    if (first.isNew !== second.isNew) return first.isNew ? -1 : 1;
    return compareByDate(direction)(first, second);
  };

// The active registrations in the chosen order, then the cancelled ones when they are shown.
const orderedRowsOf = (
  rows: DashboardRegistrationRow[],
  direction: SortDirection,
  showsCancelled: boolean,
): DashboardRegistrationRow[] => {
  const active = rows.filter((row) => !row.cancelled).sort(newsFirstByDate(direction));
  if (!showsCancelled) return active;
  const cancelled = rows.filter((row) => row.cancelled).sort(newsFirstByDate(direction));
  return [...active, ...cancelled];
};

function CompetitionCell({ row }: { row: DashboardRegistrationRow }) {
  return (
    <span className="registration-table-competition">
      <InstitutionLogoTile logoUrl={row.logoUrl} />
      <span className="registration-table-name">
        <span className="registration-table-title">{row.competitionTitle}</span>
        {row.subtitle ? <span className="record-meta">{row.subtitle}</span> : null}
        {row.cancelled ? (
          <span className="status-badge" data-status="closed">
            Dibatalkan
          </span>
        ) : null}
      </span>
    </span>
  );
}

function KindCell({ row }: { row: DashboardRegistrationRow }) {
  return (
    <span className="registration-table-stack">
      <span>{row.kind === "team" ? "Tim" : "Individu"}</span>
      {row.teamRole ? <span className="record-meta">{row.teamRole}</span> : null}
    </span>
  );
}

function DateCell({ row, now }: { row: DashboardRegistrationRow; now: Date }) {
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

function ActivityCell({ row }: { row: DashboardRegistrationRow }) {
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

function SubmissionLink({ row }: { row: DashboardRegistrationRow }) {
  return (
    <ButtonLink
      href={row.submissionHref}
      variant="link"
      size="sm"
      leadingIcon={<Icon name={row.submissionOpen ? "upload" : "eye"} size="sm" />}
    >
      {row.submissionOpen ? "Kirim karya" : "Lihat karya"}
    </ButtonLink>
  );
}

const tableRowOf = (row: DashboardRegistrationRow, now: Date): TableRowData => ({
  key: row.id,
  highlighted: row.isNew,
  cells: {
    competition: <CompetitionCell row={row} />,
    kind: <KindCell row={row} />,
    date: <DateCell row={row} now={now} />,
    activity: <ActivityCell row={row} />,
    submission: <SubmissionLink row={row} />,
    open: (
      <IconButtonLink
        href={row.openHref}
        icon="chevron-right"
        variant="plain"
        label={`Buka ${row.competitionTitle}`}
      />
    ),
  },
});

function KindFilterBar({
  filter,
  counts,
  onChange,
}: {
  filter: KindFilter;
  counts: Record<KindFilter, number>;
  onChange: (filter: KindFilter) => void;
}) {
  return (
    <div className="segmented-filter" role="group" aria-label="Jenis pendaftaran">
      {KIND_FILTERS.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={filter === option.id}
          onClick={() => onChange(option.id)}
        >
          {option.label}
          <span className="data-text">{counts[option.id]}</span>
        </button>
      ))}
    </div>
  );
}

/** Pendaftaran Anda: every registration of the candidate in one table, filtered, ordered and paged. */
export function RegistrationTable({
  rows,
  nowIso,
}: {
  rows: DashboardRegistrationRow[];
  nowIso: string;
}) {
  const now = new Date(nowIso);
  const [filter, setFilter] = useState<KindFilter>("all");
  const [direction, setDirection] = useState<SortDirection>("ascending");
  const [showsCancelled, setShowsCancelled] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  const counts: Record<KindFilter, number> = {
    all: rows.length,
    individual: rows.filter((row) => row.kind === "individual").length,
    team: rows.filter((row) => row.kind === "team").length,
  };
  const filtered = rows.filter((row) => matchesKind(row, filter));
  const cancelledCount = filtered.filter((row) => row.cancelled).length;
  const ordered = orderedRowsOf(filtered, direction, showsCancelled);
  // Registrations with news among the rows the table shows, each counted once (DEC-0346), so the
  // count never names a row the filter or the folded cancelled rows hide.
  const newCount = ordered.filter((row) => row.isNew).length;
  const totalPages = Math.max(1, Math.ceil(ordered.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const firstIndex = (currentPage - 1) * pageSize;
  const pageRows = ordered.slice(firstIndex, firstIndex + pageSize);

  const changeFilter = (next: KindFilter) => {
    setFilter(next);
    setPage(1);
  };

  const columns: TableColumn[] = [
    { key: "competition", header: "Lomba", kind: "name", wide: true },
    { key: "kind", header: "Jenis" },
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
    { key: "activity", header: "Aktivitas terkini" },
    { key: "submission", header: "Karya", kind: "control", hideHeader: true },
    { key: "open", header: "Buka", kind: "control", hideHeader: true },
  ];

  const footer = (
    <div className="registration-table-footer">
      <div>
        {cancelledCount > 0 ? (
          <button
            type="button"
            className="ui-table-link"
            aria-expanded={showsCancelled}
            onClick={() => {
              setShowsCancelled((current) => !current);
              setPage(1);
            }}
          >
            <Icon name={showsCancelled ? "chevron-down" : "chevron-right"} size="sm" />
            <span>
              {showsCancelled
                ? `Sembunyikan ${cancelledCount} pendaftaran yang dibatalkan`
                : `Tampilkan ${cancelledCount} pendaftaran yang dibatalkan`}
            </span>
          </button>
        ) : null}
      </div>
      <div className="registration-table-paging">
        {ordered.length > 0 ? (
          <span className="record-meta data-text">
            {`${firstIndex + 1}–${firstIndex + pageRows.length} dari ${ordered.length}`}
          </span>
        ) : null}
        <Pagination
          page={currentPage}
          totalPages={totalPages}
          label="Halaman pendaftaran"
          onPageChange={setPage}
        />
        <SelectField
          className="registration-table-page-size"
          label="Baris per halaman"
          options={PAGE_SIZE_OPTIONS.map((size) => ({
            value: String(size),
            label: `${size} baris`,
          }))}
          value={String(pageSize)}
          onChange={(value) => {
            setPageSize(Number(value));
            setPage(1);
          }}
        />
      </div>
      <ButtonLink href="/candidate-dashboard/results" variant="link" size="sm">
        Lihat riwayat lomba
        <Icon name="chevron-right" size="sm" />
      </ButtonLink>
    </div>
  );

  return (
    <section className="content-section registration-table" aria-labelledby="registrations-heading">
      <div className="section-heading registration-table-heading">
        <div className="registration-table-title-row">
          <h2 id="registrations-heading">Pendaftaran Anda</h2>
          {newCount > 0 ? (
            <span className="registration-table-news">{`${newCount} pembaruan`}</span>
          ) : null}
        </div>
        <KindFilterBar filter={filter} counts={counts} onChange={changeFilter} />
      </div>
      {filtered.length === 0 ? (
        <EmptyState
          kind="nothing-yet"
          size="compact"
          title="Belum ada pendaftaran"
          description="Lomba yang Anda ikuti, sendiri atau bersama tim, akan muncul di sini."
        />
      ) : pageRows.length === 0 ? (
        // Every registration of this filter is cancelled and hidden: the bar still offers them.
        <div className="ui-table-frame">
          <p className="registration-table-none">Tidak ada pendaftaran aktif.</p>
          <div className="ui-table-footer">{footer}</div>
        </div>
      ) : (
        <Table
          label="Pendaftaran Anda"
          columns={columns}
          rows={pageRows.map((row) => tableRowOf(row, now))}
          stacked
          footer={footer}
        />
      )}
    </section>
  );
}
