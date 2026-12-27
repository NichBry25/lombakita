"use client";

import { useState } from "react";
import {
  SegmentedCountFilter,
  TablePaging,
  usePagedRows,
} from "@/components/dashboard/table-parts";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { InstitutionLogoTile } from "@/components/institution/institution-logo-tile";
import {
  EmptyState,
  IconButtonLink,
  Table,
  type TableColumn,
  type TableRowData,
} from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import { DATE_LOCALES } from "@/lib/dates/date-format";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { ORGANIZER_DASHBOARD_WORDS } from "@/lib/language/words/organizer-dashboard-words";
import {
  countdownLabelOf,
  daysFromToday,
  isNearDeadline,
} from "@/app/candidate-dashboard/dashboard-dates";
import type { DashboardLombaRow } from "./host-dashboard-view";

type StatusFilter = "all" | "published" | "draft";
type SortDirection = "ascending" | "descending";

type DashboardWords = (typeof ORGANIZER_DASHBOARD_WORDS)[AppLanguage];

const statusFiltersOf = (words: DashboardWords): { id: StatusFilter; label: string }[] => [
  { id: "all", label: words.table.allFilter },
  { id: "published", label: words.competitionStatuses.published },
  { id: "draft", label: words.competitionStatuses.draft },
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
  const language = useLanguage();
  const words = useWords(ORGANIZER_DASHBOARD_WORDS).table;
  if (row.nextDate === null) return <span className="record-meta">{words.noActiveDeadline}</span>;
  const days = daysFromToday(new Date(row.nextDate), now);
  return (
    <span className="registration-table-stack">
      <LocalDate value={row.nextDate} format="shortDate" />
      <span className="registration-table-countdown" data-near={isNearDeadline(days) || undefined}>
        {countdownLabelOf(days, language)}
      </span>
    </span>
  );
}

function ActivityCell({ row }: { row: DashboardLombaRow }) {
  const words = useWords(ORGANIZER_DASHBOARD_WORDS).table;
  if (row.activity === null) return null;
  return (
    <span className="registration-table-stack">
      <span className="registration-table-activity" data-new={row.isNew || undefined}>
        {row.activity.label}
        {row.isNew ? <span className="registration-table-new">{words.newMark}</span> : null}
      </span>
      <span className="record-meta">
        <LocalDate value={row.activity.at} format="dayMonthShortNumeric" />
      </span>
    </span>
  );
}

const tableRowOf = (row: DashboardLombaRow, now: Date, language: AppLanguage): TableRowData => ({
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
    participants: (
      <span className="data-text">
        {row.participantCount.toLocaleString(DATE_LOCALES[language])}
      </span>
    ),
    activity: row.activity === null ? null : <ActivityCell row={row} />,
    open: (
      <IconButtonLink
        href={row.manageHref}
        icon="chevron-right"
        variant="plain"
        label={wordsIn(ORGANIZER_DASHBOARD_WORDS, language).table.manageName(row.title)}
      />
    ),
  },
});

/** Lomba Anda: every hosted lomba of the organizer's institutions in one table. */
export function LombaTable({ rows, nowIso }: { rows: DashboardLombaRow[]; nowIso: string }) {
  const language = useLanguage();
  const words = useWords(ORGANIZER_DASHBOARD_WORDS);
  const now = new Date(nowIso);
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [direction, setDirection] = useState<SortDirection>("ascending");

  const counts: Record<StatusFilter, number> = {
    all: rows.length,
    published: rows.filter((row) => row.status === "published").length,
    draft: rows.filter((row) => row.status === "draft").length,
  };
  const ordered = rows
    .filter((row) => matchesStatus(row, filter))
    .sort(waitingFirstByDate(direction));
  const { pageRows, pagingProps, returnToFirstPage } = usePagedRows(ordered);

  const changeFilter = (next: StatusFilter) => {
    setFilter(next);
    returnToFirstPage();
  };

  const columns: TableColumn[] = [
    { key: "lomba", header: words.table.competitionColumn, kind: "name", wide: true },
    { key: "status", header: words.table.statusColumn, kind: "pill" },
    {
      key: "date",
      header: words.table.dateColumn,
      nowrap: true,
      sort: {
        direction,
        onToggle: () =>
          setDirection((current) => (current === "ascending" ? "descending" : "ascending")),
      },
    },
    { key: "participants", header: words.table.participantsColumn },
    { key: "activity", header: words.table.activityColumn },
    { key: "open", header: words.table.openColumn, kind: "control", hideHeader: true },
  ];

  const footer = (
    <div className="registration-table-footer">
      <div />
      <TablePaging label={words.table.pagingName} {...pagingProps} />
      <div />
    </div>
  );

  return (
    <section className="content-section registration-table" aria-labelledby="host-lomba-heading">
      <div className="section-heading registration-table-heading">
        <h2 id="host-lomba-heading">{words.table.heading}</h2>
        <SegmentedCountFilter
          label={words.table.statusFilterName}
          options={statusFiltersOf(words)}
          counts={counts}
          selected={filter}
          onChange={changeFilter}
        />
      </div>
      {ordered.length === 0 ? (
        <EmptyState
          kind="nothing-yet"
          size="compact"
          title={rows.length === 0 ? words.table.emptyTitle : words.table.noMatchTitle}
          description={words.table.emptyDescription}
        />
      ) : (
        <Table
          label={words.table.heading}
          columns={columns}
          rows={pageRows.map((row) => tableRowOf(row, now, language))}
          stacked
          footer={footer}
        />
      )}
    </section>
  );
}
