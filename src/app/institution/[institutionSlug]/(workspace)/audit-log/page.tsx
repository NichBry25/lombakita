import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { AccessError } from "@/server/auth/access-core";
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
import { pageSizeOf, ROWS_KEY } from "@/lib/pagination/page-size";
import { parsePageParam } from "@/lib/pagination/page-param";
import { redirectPastLastPage } from "@/lib/pagination/past-last-page";
import { keptAddressValues, PAGE_KEY, type PagingAddress } from "@/lib/pagination/paging-address";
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

const HIDDEN_FROM_ENTRANT_SUMMARY = "Disembunyikan karena Anda terdaftar di lomba ini.";

type Props = {
  params: Promise<{ institutionSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

// Aktor and Waktu carry their filters in their headers.
const auditColumnsOf = (actorFilter: ReactNode, timeFilter: ReactNode): TableColumn[] => [
  { key: "event", header: "Peristiwa", kind: "name" },
  { key: "actor", header: "Aktor", kind: "text", headerAction: actorFilter },
  { key: "summary", header: "Ringkasan", kind: "long" },
  { key: "time", header: "Waktu", kind: "date", headerAction: timeFilter },
  { key: "data", header: "Tindakan", kind: "control", hideHeader: true },
];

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
    toAuditLogQuery(filters, choices.eventTypes),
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
    .map((action) => ({ value: action, label: auditEventName(action) }))
    .sort((a, b) => a.label.localeCompare(b.label, "id"));
  const actorOptions = choices.actors.map((row) => ({ value: row.id, label: row.name ?? row.id }));
  const isFiltered = hasAuditLogFilters(filters);

  const totalPages = Math.max(1, Math.ceil(total / limit));

  const auditRows: TableRowData[] = events.map((event) => ({
    key: event.id,
    cells: {
      event: auditEventName(event.eventType),
      actor: event.actorName,
      summary: event.isHiddenFromEntrant
        ? HIDDEN_FROM_ENTRANT_SUMMARY
        : auditEventSummary(event.eventType, event.metadata, event.participantRemoval),
      time: <LocalDate value={event.createdAt} format="shortDateTimeSeconds" />,
      data: event.isHiddenFromEntrant ? null : <TableExpandToggle>Lihat data</TableExpandToggle>,
    },
    band: event.isHiddenFromEntrant ? undefined : (
      <TableDataList entries={auditEventDataEntries(event.metadata)} />
    ),
  }));

  return (
    <main className="page-shell app-page audit-log-page">
      <TileHeader
        tile={<HeaderPictureTile pictureUrl={logoUrl} motifSeedText={institutionName} />}
        title="Log audit"
        subLine={`Riwayat perubahan penting untuk ${institutionName}, diurutkan dari yang terbaru.`}
        backHref={`/institution/${institutionSlug}`}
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
          title={isFiltered ? "Tidak ada entri yang cocok" : "Belum ada entri audit"}
          description={
            isFiltered
              ? "Coba kata kunci lain atau longgarkan filternya."
              : "Tindakan administratif dan perubahan penting akan muncul di sini."
          }
          action={
            isFiltered
              ? {
                  label: "Bersihkan filter",
                  href: auditLogHref(path, withoutAuditLogFilters(filters)),
                }
              : undefined
          }
        />
      ) : (
        <section className="content-section">
          <div className="section-heading">
            <div>
              <h2>{total} entri tercatat</h2>
            </div>
          </div>
          <Table
            label="Log audit"
            columns={auditColumnsOf(
              <AuditActorFilter path={path} filters={filters} actors={actorOptions} />,
              <AuditTimeFilter path={path} filters={filters} />,
            )}
            rows={auditRows}
            stacked
          />
        </section>
      )}

      <TablePaging
        label="Halaman log audit"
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
function toAuditLogQuery(filters: AuditLogFilters, eventTypes: readonly string[]): AuditLogQuery {
  const needle = filters.q.toLowerCase();
  return {
    eventType: filters.event,
    actorUserId: filters.actor,
    fromInclusive: filters.from ? startOfWibDay(filters.from) : null,
    toExclusive: filters.to ? endOfWibDayExclusive(filters.to) : null,
    text: filters.q,
    eventTypesNamedByText: filters.q
      ? eventTypes.filter((action) => auditEventName(action).toLowerCase().includes(needle))
      : [],
  };
}
