"use client";

import { useState } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import {
  SegmentedCountFilter,
  TablePaging,
  usePagedRows,
} from "@/components/dashboard/table-parts";
import {
  ButtonLink,
  EmptyState,
  Icon,
  IconButtonLink,
  Table,
  type TableColumn,
  type TableRowData,
} from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import { InstitutionLogoTile } from "@/components/institution/institution-logo-tile";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { CANDIDATE_DASHBOARD_WORDS } from "@/lib/language/words/candidate-dashboard-words";
import { countdownLabelOf, daysFromToday, isNearDeadline } from "./dashboard-dates";

export type NextDateKind = "registration_closes" | "event_starts" | "event_ends";

export type DashboardRegistrationRow = {
  id: string;
  kind: "individual" | "team";
  competitionTitle: string;
  // The cabang of the registration, or the team name of a team registration.
  subtitle: string | null;
  // The role on a team registration, captain or member, as the words the cell shows.
  teamRole: string | null;
  cancelled: boolean;
  // The next date of the registration that has not passed, as an ISO string.
  nextDate: string | null;
  // Which date of the registration nextDate is. Null exactly when nextDate is null.
  nextDateKind: NextDateKind | null;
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

const KIND_FILTERS: { id: KindFilter }[] = [{ id: "all" }, { id: "individual" }, { id: "team" }];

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
  const words = useWords(CANDIDATE_DASHBOARD_WORDS).table;

  return (
    <span className="registration-table-competition">
      <InstitutionLogoTile logoUrl={row.logoUrl} />
      <span className="registration-table-name">
        <span className="registration-table-title">{row.competitionTitle}</span>
        {row.subtitle ? <span className="record-meta">{row.subtitle}</span> : null}
        {row.cancelled ? (
          <span className="status-badge" data-status="closed">
            {words.canceledBadge}
          </span>
        ) : null}
      </span>
    </span>
  );
}

function KindCell({ row }: { row: DashboardRegistrationRow }) {
  const words = useWords(CANDIDATE_DASHBOARD_WORDS).table;

  return (
    <span className="registration-table-stack">
      <span>{words.kindNames[row.kind]}</span>
      {row.teamRole ? <span className="record-meta">{row.teamRole}</span> : null}
    </span>
  );
}

function DateCell({ row, now }: { row: DashboardRegistrationRow; now: Date }) {
  const language = useLanguage();
  const words = useWords(CANDIDATE_DASHBOARD_WORDS);
  if (row.nextDate === null || row.nextDateKind === null) {
    return <span className="record-meta">{words.days.noActiveDeadline}</span>;
  }
  const days = daysFromToday(new Date(row.nextDate), now);
  const kindName = words.table.nextDateNames[row.nextDateKind];
  // On a phone each fact is its own "label: value" line: the date under the name of its kind, the
  // countdown under Berikutnya. The labels show only there, and the kind name under the date hides.
  return (
    <span className="registration-table-stack" data-facts="date">
      <span className="registration-table-fact">
        <span className="registration-table-fact-label">{`${kindName}: `}</span>
        <LocalDate value={row.nextDate} format="shortDate" />
      </span>
      <span className="record-meta registration-table-kind-name">{kindName}</span>
      <span className="registration-table-fact registration-table-fact-first">
        <span className="registration-table-fact-label">{words.table.nextFactLead}</span>
        <span
          className="registration-table-countdown"
          data-near={isNearDeadline(days) || undefined}
        >
          {countdownLabelOf(days, language)}
        </span>
      </span>
    </span>
  );
}

function ActivityCell({ row }: { row: DashboardRegistrationRow }) {
  const words = useWords(CANDIDATE_DASHBOARD_WORDS).table;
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

function SubmissionLink({ row }: { row: DashboardRegistrationRow }) {
  const words = useWords(CANDIDATE_DASHBOARD_WORDS).table;

  return (
    <ButtonLink
      href={row.submissionHref}
      variant="link"
      size="sm"
      leadingIcon={<Icon name={row.submissionOpen ? "upload" : "eye"} size="sm" />}
    >
      {row.submissionOpen ? words.sendSubmissionLink : words.viewSubmissionLink}
    </ButtonLink>
  );
}

const tableRowOf = (
  row: DashboardRegistrationRow,
  now: Date,
  language: AppLanguage,
): TableRowData => ({
  key: row.id,
  highlighted: row.isNew,
  cells: {
    competition: <CompetitionCell row={row} />,
    kind: <KindCell row={row} />,
    date: <DateCell row={row} now={now} />,
    activity: row.activity === null ? null : <ActivityCell row={row} />,
    submission: <SubmissionLink row={row} />,
    open: (
      <IconButtonLink
        href={row.openHref}
        icon="chevron-right"
        variant="plain"
        label={wordsIn(CANDIDATE_DASHBOARD_WORDS, language).table.openName(row.competitionTitle)}
      />
    ),
  },
});

/** Pendaftaran Anda: every registration of the candidate in one table, filtered, ordered and paged. */
export function RegistrationTable({
  rows,
  nowIso,
}: {
  rows: DashboardRegistrationRow[];
  nowIso: string;
}) {
  const language = useLanguage();
  const words = useWords(CANDIDATE_DASHBOARD_WORDS).table;
  const now = new Date(nowIso);
  const [filter, setFilter] = useState<KindFilter>("all");
  const [direction, setDirection] = useState<SortDirection>("ascending");
  const [showsCancelled, setShowsCancelled] = useState(false);

  const countedRows = showsCancelled ? rows : rows.filter((row) => !row.cancelled);
  const counts: Record<KindFilter, number> = {
    all: countedRows.length,
    individual: countedRows.filter((row) => row.kind === "individual").length,
    team: countedRows.filter((row) => row.kind === "team").length,
  };
  const filtered = rows.filter((row) => matchesKind(row, filter));
  const cancelledCount = filtered.filter((row) => row.cancelled).length;
  const ordered = orderedRowsOf(filtered, direction, showsCancelled);
  // Registrations with news among the rows the table shows, each counted once (DEC-0346), so the
  // count never names a row the filter or the folded cancelled rows hide.
  const newCount = ordered.filter((row) => row.isNew).length;
  const { pageRows, pagingProps, returnToFirstPage } = usePagedRows(ordered);

  const changeFilter = (next: KindFilter) => {
    setFilter(next);
    returnToFirstPage();
  };

  const columns: TableColumn[] = [
    { key: "competition", header: words.competitionColumn, kind: "name", wide: true },
    { key: "kind", header: words.kindColumn },
    {
      key: "date",
      header: words.nextDateColumn,
      nowrap: true,
      sort: {
        direction,
        onToggle: () =>
          setDirection((current) => (current === "ascending" ? "descending" : "ascending")),
      },
    },
    { key: "activity", header: words.activityColumn },
    { key: "submission", header: words.submissionColumn, kind: "control", hideHeader: true },
    { key: "open", header: words.openColumn, kind: "control", hideHeader: true },
  ];

  const footer = (
    <div className="registration-table-footer">
      <div>
        {cancelledCount > 0 ? (
          <button
            type="button"
            className="ui-table-link"
            aria-expanded={showsCancelled}
            aria-label={
              showsCancelled
                ? words.hideCanceledName(cancelledCount)
                : words.showCanceledName(cancelledCount)
            }
            onClick={() => {
              setShowsCancelled((current) => !current);
              returnToFirstPage();
            }}
          >
            <span>{words.canceledToggle(cancelledCount)}</span>
            <Icon name="chevron-down" size="sm" className="ui-table-chevron" />
          </button>
        ) : null}
      </div>
      <TablePaging label={words.pagingName} {...pagingProps} />
      <ButtonLink
        href="/candidate-dashboard/results"
        variant="link"
        size="sm"
        aria-label={words.historyLinkName}
      >
        {words.historyLink}
        <Icon name="chevron-right" size="sm" />
      </ButtonLink>
    </div>
  );

  return (
    <section className="content-section registration-table" aria-labelledby="registrations-heading">
      <div className="section-heading registration-table-heading">
        <div className="registration-table-title-row">
          <h2 id="registrations-heading">{words.heading}</h2>
          {newCount > 0 ? (
            <span className="registration-table-news">{words.updateCount(newCount)}</span>
          ) : null}
        </div>
        <SegmentedCountFilter
          label={words.kindFilterName}
          options={KIND_FILTERS.map(({ id }) => ({ id, label: words.kindNames[id] }))}
          counts={counts}
          selected={filter}
          onChange={changeFilter}
        />
      </div>
      {filtered.length === 0 ? (
        <EmptyState
          kind="nothing-yet"
          size="compact"
          title={words.emptyTitle}
          description={words.emptyDescription}
        />
      ) : pageRows.length === 0 ? (
        // Every registration of this filter is cancelled and hidden: the bar still offers them.
        <div className="ui-table-frame registration-table-empty">
          <p className="registration-table-none">{words.noActiveRegistration}</p>
          <div className="ui-table-footer">{footer}</div>
        </div>
      ) : (
        <Table
          label={words.heading}
          columns={columns}
          rows={pageRows.map((row) => tableRowOf(row, now, language))}
          stacked
          footer={footer}
        />
      )}
    </section>
  );
}
