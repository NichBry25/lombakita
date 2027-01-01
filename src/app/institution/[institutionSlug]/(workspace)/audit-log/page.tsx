import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { AccessError } from "@/server/auth/access-core";
import { DEIDENTIFIED_DISPLAY_NAME } from "@/server/accounts/deidentified-identity";
import { requireRolePage } from "@/server/auth/page-guard";
import { getDb } from "@/server/db/client";
import { requireAdminInstitutionBySlug } from "@/server/institution-members/member-service";
import { loadInstitutionVerificationSummaryBySlug } from "@/server/institution-workspace/institution-service";
import { resolveInstitutionMediaUrl } from "@/server/institution-workspace/institution-media-urls";
import {
  listAuditLogFilterChoices,
  listAuditLogPage,
  type AuditLogQuery,
} from "@/server/institution-workspace/audit-log-query";
import {
  EmptyState,
  HeaderPictureTile,
  Table,
  TableDataList,
  TableExpandToggle,
  TileHeader,
  type TableColumn,
  type TableRowData,
} from "@/components/ui";
import { TablePaging } from "@/components/dashboard/table-parts";
import { LocalDate } from "@/components/ui/local-date";
import { shownStoredText, storedTextsShownHolding } from "@/lib/accounts/shown-stored-text";
import type { AppLanguage } from "@/lib/language/app-languages";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { AUDIT_LOG_WORDS } from "@/lib/language/words/audit-log-words";
import { pageSizeOf, ROWS_KEY } from "@/lib/pagination/page-size";
import { parsePageParam } from "@/lib/pagination/page-param";
import { redirectPastLastPage } from "@/lib/pagination/past-last-page";
import { keptAddressValues, PAGE_KEY, type PagingAddress } from "@/lib/pagination/paging-address";
import { readRequestLanguage } from "@/server/language/request-language";
import { auditEventDataEntries, auditEventName, auditEventSummary } from "./audit-event-display";
import { AuditActorFilter, AuditTimeFilter } from "./audit-log-column-filters";
import { AuditLogControls } from "./audit-log-controls";
import {
  auditLogHref,
  endOfWibDayExclusive,
  hasAuditLogFilters,
  readAuditLogFilters,
  startOfWibDay,
  withoutAuditLogFilters,
  type AuditLogFilters,
} from "./audit-log-filters";

const AUDIT_LOG_PAGE_SIZE = 50;

type Props = {
  params: Promise<{ institutionSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

// Aktor and Waktu carry their filters in their headers.
const auditColumnsOf = (
  actorFilter: ReactNode,
  timeFilter: ReactNode,
  language: AppLanguage,
): TableColumn[] => {
  const headers = wordsIn(AUDIT_LOG_WORDS, language).columns;
  return [
    { key: "event", header: headers.event, kind: "name" },
    { key: "actor", header: headers.actor, kind: "text", headerAction: actorFilter },
    { key: "summary", header: headers.summary, kind: "long" },
    { key: "time", header: headers.time, kind: "date", headerAction: timeFilter },
    { key: "data", header: headers.actions, kind: "control", hideHeader: true },
  ];
};

export default async function AuditLogPage({ params, searchParams }: Props) {
  const { institutionSlug } = await params;
  const sp = await searchParams;

  const path = `/institution/${institutionSlug}/audit-log`;
  const session = await requireRolePage("recruiter", { callbackPath: path });

  const db = getDb();
  let institutionId: string;
  try {
    ({ institutionId } = await requireAdminInstitutionBySlug(
      session.user.id,
      institutionSlug.trim().toLowerCase(),
      db,
    ));
  } catch (e) {
    if (e instanceof AccessError && e.code === "account_state_unavailable") throw e;
    if (e instanceof AccessError) redirect("/");
    throw e;
  }

  const language = await readRequestLanguage();
  const words = wordsIn(AUDIT_LOG_WORDS, language);

  const page = parsePageParam(sp[PAGE_KEY]) ?? 1;
  const limit = pageSizeOf(sp[ROWS_KEY], AUDIT_LOG_PAGE_SIZE);
  const offset = (page - 1) * limit;

  const summary = await loadInstitutionVerificationSummaryBySlug(institutionSlug);
  const institutionName = summary?.displayName || institutionSlug;
  const logoUrl = await resolveInstitutionMediaUrl(summary?.logoR2Key ?? null);

  const filters = readAuditLogFilters(sp);
  const choices = await listAuditLogFilterChoices(institutionId, db);
  const { rows: events, total } = await listAuditLogPage(
    institutionId,
    session.user.id,
    toAuditLogQuery(filters, choices.eventTypes, language),
    { limit, offset },
    db,
  );

  const pagingAddress: PagingAddress = {
    path,
    kept: keptAddressValues(sp, [PAGE_KEY, ROWS_KEY]),
    defaultPageSize: AUDIT_LOG_PAGE_SIZE,
  };
  redirectPastLastPage(pagingAddress, { page, total, pageSize: limit });

  const eventOptions = choices.eventTypes
    .map((action) => ({ value: action, label: auditEventName(action, language) }))
    .sort((a, b) => a.label.localeCompare(b.label, language));
  const actorOptions = choices.actors.map((row) => ({
    value: row.id,
    label: shownStoredText(row.name ?? row.id, language),
  }));
  const isFiltered = hasAuditLogFilters(filters);

  const totalPages = Math.max(1, Math.ceil(total / limit));

  const auditRows: TableRowData[] = events.map((event) => ({
    key: event.id,
    cells: {
      event: auditEventName(event.eventType, language),
      actor: event.actorName === null ? null : shownStoredText(event.actorName, language),
      summary: event.isHiddenFromEntrant
        ? words.hiddenFromEntrant
        : auditEventSummary(event.eventType, event.metadata, event.participantRemoval, language),
      time: <LocalDate value={event.createdAt} format="shortDateTimeSeconds" />,
      data: event.isHiddenFromEntrant ? null : (
        <TableExpandToggle>{words.viewData}</TableExpandToggle>
      ),
    },
    band: event.isHiddenFromEntrant ? undefined : (
      <TableDataList entries={auditEventDataEntries(event.metadata)} />
    ),
  }));

  return (
    <main className="page-shell app-page audit-log-page">
      <TileHeader
        tile={<HeaderPictureTile pictureUrl={logoUrl} motifSeedText={institutionName} />}
        title={words.title}
        subLine={words.history(institutionName)}
        backHref={addressInLanguage(language, `/institution/${institutionSlug}`)}
        language={language}
      />

      {choices.eventTypes.length > 0 ? (
        <AuditLogControls
          key={auditLogHref(path, filters)}
          path={path}
          filters={filters}
          events={eventOptions}
          actors={actorOptions}
          matchCount={total}
        />
      ) : null}

      {events.length === 0 ? (
        <EmptyState
          kind={isFiltered ? "no-match" : "nothing-yet"}
          title={isFiltered ? words.noMatchTitle : words.emptyTitle}
          description={isFiltered ? words.noMatchDescription : words.emptyDescription}
          action={
            isFiltered
              ? {
                  label: words.clearFilters,
                  href: auditLogHref(path, withoutAuditLogFilters(filters)),
                }
              : undefined
          }
        />
      ) : (
        <section className="content-section">
          <div className="section-heading">
            <div>
              <h2>{words.entryCount(total)}</h2>
            </div>
          </div>
          <Table
            label={words.title}
            columns={auditColumnsOf(
              <AuditActorFilter path={path} filters={filters} actors={actorOptions} />,
              <AuditTimeFilter path={path} filters={filters} />,
              language,
            )}
            rows={auditRows}
            stacked
          />
        </section>
      )}

      <TablePaging
        label={words.pagingName}
        className="card-list-paging"
        firstIndex={offset}
        shownCount={events.length}
        total={total}
        page={page}
        totalPages={totalPages}
        pageSize={limit}
        address={pagingAddress}
      />
    </main>
  );
}

/** The page's filters as the log query reads them, with Cari resolved to shown event names. */
function toAuditLogQuery(
  filters: AuditLogFilters,
  eventTypes: readonly string[],
  language: AppLanguage,
): AuditLogQuery {
  const needle = filters.q.toLowerCase();
  return {
    eventType: filters.event,
    actorUserId: filters.actor,
    fromInclusive: filters.from ? startOfWibDay(filters.from) : null,
    toExclusive: filters.to ? endOfWibDayExclusive(filters.to) : null,
    text: filters.q,
    eventTypesNamedByText: filters.q
      ? eventTypes.filter((action) =>
          auditEventName(action, language).toLowerCase().includes(needle),
        )
      : [],
    actorNamesNamedByText: storedTextsShownHolding(
      filters.q,
      [DEIDENTIFIED_DISPLAY_NAME],
      language,
    ),
  };
}
