import { notFound, redirect } from "next/navigation";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { ExportDownloadLink } from "./export-download-link";
import { ParticipantsFilterForm } from "./filter-form";
import { AccessError } from "@/server/auth/access-core";
import { requireRolePage } from "@/server/auth/page-guard";
import { DEIDENTIFIED_DISPLAY_NAME } from "@/server/accounts/deidentified-identity";
import { getDb, type Database } from "@/server/db/client";
import { CompetitionError } from "@/server/competitions/competition-core";
import { assertInstitutionNotSuspended } from "@/server/competitions/competition-access";
import {
  getCompetitionIdentityByInstitutionAndSlug,
  loadCompetitionPricing,
} from "@/server/competitions/competition-service";
import { hasPaidCabang, isPaidCompetition } from "@/lib/competitions/paid-competition";
import { hasCompetitionStarted } from "@/lib/competitions/competition-withdrawal";
import {
  bulkPublishWaitMessageOf,
  hasEventEnded,
} from "@/lib/competitions/bulk-result-publish-window";
import { truncateText } from "@/lib/text/truncate";
import { requireAdminInstitutionBySlug } from "@/server/institution-members/member-service";
import {
  loadHostedCategories,
  resolveRequestedCabang,
  type StoredHostedCategory,
} from "@/server/competitions/hosted-cabang-store";
import { getCabangParticipationSummary } from "@/server/competitions/competition-participation-service";
import { closeInstantOf } from "@/server/reposts/repost-category-fields";
import { CabangParticipationPanel } from "@/components/institution/cabang-participation-panel";
import { CabangResultsPublishButton } from "@/components/institution/cabang-results-publish-button";
import {
  listCompetitionParticipants,
  PARTICIPANTS_PAGE_SIZE,
  type ListedParticipant,
} from "@/server/participants/participant-service";
import { holdsEntryInCompetition } from "@/server/participants/competition-entry-reads";
import {
  listDocumentRequestsForCompetition,
  listDocumentRequestTargets,
  listUnmetDocumentRegistrations,
} from "@/server/registration-documents/registration-document-service";
import {
  MAX_BATCH_REGISTRATIONS,
  isDocumentAskingPausedUntilStart,
} from "@/server/registration-documents/registration-document-core";
import {
  documentRequestStatusLabelsOf,
  documentRequestTone,
} from "@/lib/registration-documents/request-status";
import { readRequestLanguage } from "@/server/language/request-language";
import { shownStoredText, storedTextsShownHolding } from "@/lib/accounts/shown-stored-text";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { PARTICIPANT_LIST_WORDS } from "@/lib/language/words/participant-list-words";
import { RESULT_FORM_WORDS } from "@/lib/language/words/result-form-words";
import { HOST_IS_ENTRANT_WORDS } from "@/lib/language/words/host-is-entrant-words";
import { BatchDocumentRequestForm } from "./batch-document-request-form";
import { UnmetDocumentsSection } from "./unmet-documents-section";
import { reviewStatusFilterOf } from "./review-status-labels";
import { ParticipantTeamMembers } from "./participant-team-members";
import {
  ButtonLink,
  EmptyState,
  Feedback,
  Icon,
  SideScrollRow,
  Table,
  TableExpandToggle,
  TableNameLink,
  TileHeader,
  type TableColumn,
  type TableRowData,
} from "@/components/ui";
import { CompetitionTopicTile } from "@/components/institution/competition-topic-tile";
import { TablePaging } from "@/components/dashboard/table-parts";
import { LocalDate } from "@/components/ui/local-date";
import { chosenRowsText, pageSizeOf, ROWS_KEY } from "@/lib/pagination/page-size";
import { parsePageParam } from "@/lib/pagination/page-param";
import { redirectPastLastPage } from "@/lib/pagination/past-last-page";
import { keptAddressValues, PAGE_KEY, type PagingAddress } from "@/lib/pagination/paging-address";
import { formatDisplayToken } from "@/lib/text/capitalize";

type Props = {
  params: Promise<{ institutionSlug: string; competitionSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const getRegistrationStatusLabel = (status: string, language: AppLanguage): string => {
  const { registrationStatuses } = wordsIn(PARTICIPANT_LIST_WORDS, language);
  const names: Partial<Record<string, string>> = registrationStatuses;
  return names[status] ?? formatDisplayToken(status);
};

const registrationStatusTone = (status: ListedParticipant["status"]): string => {
  if (status === "confirmed") return "open";
  if (status === "cancelled") return "closed";
  return "awaiting";
};

const describeSubmission = (
  submission: ListedParticipant["submission"],
  language: AppLanguage,
): string => {
  const { submissionStates } = wordsIn(PARTICIPANT_LIST_WORDS, language);
  if (!submission) return submissionStates.none;
  return submissionStates.uploaded;
};

const participantColumnsOf = (language: AppLanguage): readonly TableColumn[] => {
  const words = wordsIn(PARTICIPANT_LIST_WORDS, language);
  return [
    { key: "name", header: words.participantColumn, kind: "name" },
    { key: "type", header: words.typeName, kind: "text" },
    { key: "status", header: words.statusName, kind: "pill" },
    { key: "members", header: words.membersColumn, kind: "number" },
    { key: "submission", header: words.submissionColumn, kind: "text" },
    { key: "review", header: words.notesName, kind: "pill" },
    { key: "documents", header: words.documentsName, kind: "pill" },
    { key: "registeredAt", header: words.registeredColumn, kind: "date" },
  ];
};

const paidCabangColumnsOf = (language: AppLanguage): readonly TableColumn[] => {
  const { paymentName } = wordsIn(PARTICIPANT_LIST_WORDS, language);
  const paymentColumn: TableColumn = { key: "payment", header: paymentName, kind: "pill" };
  return participantColumnsOf(language).flatMap((column) =>
    column.key === "status" ? [column, paymentColumn] : [column],
  );
};

// The columns a host who holds an entry in the competition does not get.
const JUDGING_COLUMN_KEYS: readonly string[] = ["submission", "review", "documents"];

function PaymentStateBadge({
  paymentState,
  language,
}: {
  paymentState: ListedParticipant["paymentState"];
  language: AppLanguage;
}) {
  if (paymentState === "not_required") return null;
  const isPaid = paymentState === "paid";
  const { paymentStates } = wordsIn(PARTICIPANT_LIST_WORDS, language);
  return (
    <span className="status-badge" data-status={isPaid ? "open" : "awaiting"}>
      {isPaid ? paymentStates.paid : paymentStates.unpaid}
    </span>
  );
}

const closeInstantOfCabang = (cabang: StoredHostedCategory): Date | null =>
  cabang.registrationEnd ? closeInstantOf(cabang.registrationEnd) : null;

// Display only: each export route refuses a suspended workspace itself, and the page asks the
// routes' own gate so the two cannot disagree.
const isWorkspaceSuspended = async (institutionId: string, db: Database): Promise<boolean> => {
  try {
    await assertInstitutionNotSuspended(institutionId, db);
    return false;
  } catch (error) {
    if (error instanceof CompetitionError && error.code === "institution_suspended") return true;
    throw error;
  }
};

export default async function ParticipantsPage({ params, searchParams }: Props) {
  const { institutionSlug, competitionSlug } = await params;
  const sp = await searchParams;

  const path = `/institution/${institutionSlug}/competitions/${competitionSlug}/participants`;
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

  let competitionId: string;
  let competitionTitle: string;
  let competitionStatus: string;
  let registrationEndAt: Date | null;
  let eventStartAt: Date | null;
  let eventEndAt: Date | null;
  let frozenAt: Date | null;
  let primaryTopic: string | null;
  try {
    ({
      id: competitionId,
      title: competitionTitle,
      status: competitionStatus,
      registrationEndAt = null,
      eventStartAt = null,
      eventEndAt = null,
      frozenAt = null,
      primaryTopic = null,
    } = await getCompetitionIdentityByInstitutionAndSlug(institutionSlug, competitionSlug, db));
  } catch (error) {
    if (isRedirectError(error)) throw error;
    if (error instanceof CompetitionError) notFound();
    throw error;
  }

  // Asked before any participant read, so this page never meets a refusal of its own services.
  const readerIsEntrant = await holdsEntryInCompetition(db, session.user.id, competitionId);

  const competitionPath = `/institution/${institutionSlug}/competitions/${competitionSlug}`;
  const requestedCabang = Array.isArray(sp.cabang) ? sp.cabang[0] : sp.cabang;
  const categories = await loadHostedCategories(db, competitionId);
  const choice = await resolveRequestedCabang(db, competitionId, requestedCabang);
  if (choice.kind === "choice_required") redirect(competitionPath);
  if (choice.kind === "not_found") notFound();

  const categoryId = choice.kind === "cabang" ? choice.categoryId : undefined;
  const cabang = categories.find((category) => category.id === categoryId) ?? null;
  const hasSeveralCabang = categories.length > 1;
  const cabangParam = hasSeveralCabang ? (categoryId ?? null) : null;

  let isPaid: boolean;
  if (cabang) {
    isPaid = hasPaidCabang([cabang]);
  } else {
    // Gates the payments link below. Reusing the pricing read the charging gate and the edit
    // classifier already share, rather than adding a third query that reads the same three columns.
    const { feeAmount } = await loadCompetitionPricing(competitionId, db);
    isPaid = isPaidCompetition(feeAmount);
  }
  const cabangIsPaid = cabang !== null && isPaid;
  const exportsWithheld = await isWorkspaceSuspended(institutionId, db);

  const resolveParam = (val: string | string[] | undefined, fallback: string): string => {
    if (!val) return fallback;
    return Array.isArray(val) ? (val[0] ?? fallback) : val;
  };

  const status = resolveParam(sp.status, "all");
  const type = resolveParam(sp.type, "all");
  const q = resolveParam(sp.q, "").trim();
  const bayarParam = resolveParam(sp.bayar, "all");
  const payment =
    cabangIsPaid && (bayarParam === "paid" || bayarParam === "unpaid") ? bayarParam : "all";
  const asksForMissingDocuments = resolveParam(sp.dokumen, "all") === "missing";
  const documents = !readerIsEntrant && asksForMissingDocuments ? "missing" : "all";
  const reviewStatus = readerIsEntrant
    ? "all"
    : reviewStatusFilterOf(resolveParam(sp.catatan, "all"));
  const page = parsePageParam(sp[PAGE_KEY]) ?? 1;
  const limit = pageSizeOf(sp[ROWS_KEY], PARTICIPANTS_PAGE_SIZE);
  const hasActiveFilter =
    status !== "all" ||
    type !== "all" ||
    q !== "" ||
    payment !== "all" ||
    documents !== "all" ||
    reviewStatus !== "all";
  const language = await readRequestLanguage();

  const result = await listCompetitionParticipants(
    institutionId,
    session.user.id,
    competitionId,
    {
      status: status as "all" | "confirmed" | "cancelled",
      type: type as "all" | "individual" | "team",
      categoryId,
      q: q === "" ? undefined : q,
      candidateNamesNamedByText: storedTextsShownHolding(q, [DEIDENTIFIED_DISPLAY_NAME], language),
      payment,
      documents,
      reviewStatus,
      cabangIsPaid,
      page,
      limit,
    },
    db,
  );

  const pagingAddress: PagingAddress = {
    path,
    kept: keptAddressValues(sp, [PAGE_KEY, ROWS_KEY]),
    defaultPageSize: PARTICIPANTS_PAGE_SIZE,
  };
  redirectPastLastPage(pagingAddress, {
    page,
    total: result.pagination.totalCount,
    pageSize: limit,
  });

  // One query for the whole competition, indexed by registration, so the table can show each
  // participant's document state without a per-row lookup. Only the newest request per participant
  // is displayed — the list is already ordered newest-first.
  const loadDocumentOverview = () =>
    Promise.all([
      listDocumentRequestsForCompetition(
        institutionId,
        session.user.id,
        competitionId,
        { categoryId },
        db,
      ),
      listDocumentRequestTargets(institutionId, session.user.id, competitionId, db, categoryId),
      listUnmetDocumentRegistrations(institutionId, session.user.id, competitionId, db, categoryId),
    ]);
  const [documentRequests, batchTargets, unmetDocumentEntries]: Awaited<
    ReturnType<typeof loadDocumentOverview>
  > = readerIsEntrant ? [[], [], []] : await loadDocumentOverview();
  const words = wordsIn(PARTICIPANT_LIST_WORDS, language);
  const { reviewStatuses } = wordsIn(RESULT_FORM_WORDS, language);
  const documentStatusNames = documentRequestStatusLabelsOf(language);

  const eventHasStarted = hasCompetitionStarted(eventStartAt);
  const publishWaitMessage = hasEventEnded(eventEndAt, new Date())
    ? null
    : bulkPublishWaitMessageOf(eventEndAt, language);
  const askingPausedUntilStart = isDocumentAskingPausedUntilStart(
    {
      status: competitionStatus,
      registrationEndAt: cabang ? closeInstantOfCabang(cabang) : registrationEndAt,
      eventStartAt,
    },
    new Date(),
  );
  const latestRequestByRegistration = new Map<string, (typeof documentRequests)[number]>();
  for (const request of documentRequests) {
    if (!latestRequestByRegistration.has(request.registrationId)) {
      latestRequestByRegistration.set(request.registrationId, request);
    }
  }

  const participantLabel = (participant: ListedParticipant): string => {
    if (participant.registrationType === "team" && participant.team) {
      return participant.team.teamName;
    }
    const storedName = participant.candidate?.displayName ?? participant.candidate?.username;
    return storedName === undefined
      ? words.unnamedParticipant
      : shownStoredText(storedName, language);
  };

  const buildParticipantRow = (participant: ListedParticipant): TableRowData => {
    const name = participantLabel(participant);
    const team = participant.registrationType === "team" ? participant.team : null;
    const latestRequest = latestRequestByRegistration.get(participant.registrationId);

    return {
      key: participant.registrationId,
      cells: {
        name: (
          <TableNameLink
            href={`${path}/${participant.registrationId}`}
            aria-label={words.reviewRegistrationName(name)}
          >
            {name}
          </TableNameLink>
        ),
        type:
          participant.registrationType === "team"
            ? words.participantTypes.team
            : words.participantTypes.individual,
        status: (
          <span className="status-badge" data-status={registrationStatusTone(participant.status)}>
            {participant.removedByHost
              ? words.registrationStatuses.removed
              : getRegistrationStatusLabel(participant.status, language)}
          </span>
        ),
        payment: <PaymentStateBadge paymentState={participant.paymentState} language={language} />,
        members: team ? (
          <TableExpandToggle label={words.teamMembersName(team.teamName)}>
            {team.activeMemberCount}
          </TableExpandToggle>
        ) : null,
        submission: describeSubmission(participant.submission, language),
        review: participant.internalReviewStatus ? (
          <span className="status-badge">{reviewStatuses[participant.internalReviewStatus]}</span>
        ) : null,
        documents: latestRequest ? (
          <span
            className="status-badge"
            data-status={documentRequestTone({
              status: latestRequest.display.status,
              reader: "organiser",
              dueAt: latestRequest.dueAt,
              now: new Date(),
            })}
          >
            {documentStatusNames[latestRequest.display.status]}
          </span>
        ) : null,
        registeredAt: <LocalDate value={participant.registeredAt} format="shortDate" />,
      },
      band: team ? <ParticipantTeamMembers team={team} language={language} /> : undefined,
    };
  };

  const participantRows = result.participants.map(buildParticipantRow);

  const exportQuery = categoryId ? `?categoryId=${encodeURIComponent(categoryId)}` : "";
  const exportBasePath = `/api/v1/institutions/${institutionSlug}/competitions/${competitionId}/export`;
  const clearedQuery = new URLSearchParams();
  if (cabangParam) clearedQuery.set("cabang", cabangParam);
  const chosenRows = chosenRowsText(sp[ROWS_KEY]);
  if (chosenRows) clearedQuery.set(ROWS_KEY, chosenRows);
  const clearedQueryText = clearedQuery.toString();
  const clearFiltersHref = clearedQueryText ? `${path}?${clearedQueryText}` : path;
  const cabangSummary = cabang
    ? await getCabangParticipationSummary(competitionId, cabang.id, db)
    : null;

  const showsParticipationDecision =
    cabang !== null &&
    cabangSummary !== null &&
    cabangSummary.minimumParticipantEntries !== null &&
    cabangSummary.minimumParticipantEntries >= 1;
  const showsPublishAll =
    !readerIsEntrant &&
    cabang !== null &&
    (cabangSummary === null || cabangSummary.state !== "cancelled");
  const paymentsHref = `${competitionPath}/payments${cabangParam ? `?cabang=${encodeURIComponent(cabangParam)}` : ""}`;
  const shownColumns = cabangIsPaid
    ? paidCabangColumnsOf(language)
    : participantColumnsOf(language);
  const columns = readerIsEntrant
    ? shownColumns.filter((column) => !JUDGING_COLUMN_KEYS.includes(column.key))
    : shownColumns;

  // A host with an entry gets no export area, so only the payments link is left for the block.
  const showsSummaryActions = !readerIsEntrant || isPaid;

  const exportArea = exportsWithheld ? (
    <p className="participant-summary-withheld">
      <Icon name="lock" size="sm" aria-hidden="true" />
      {words.exports.withheld}
    </p>
  ) : (
    <SideScrollRow as="nav" className="participant-summary-exports" aria-label={words.exports.name}>
      <ExportDownloadLink
        href={`${exportBasePath}/registrants${exportQuery}`}
        label={words.exports.registrants}
        fallbackFileName="pendaftar.csv"
      />
      <ExportDownloadLink
        href={`${exportBasePath}/submissions${exportQuery}`}
        label={words.exports.submissions}
        fallbackFileName="karya.csv"
      />
      <ExportDownloadLink
        href={`${exportBasePath}/results${exportQuery}`}
        label={words.exports.results}
        fallbackFileName="hasil.csv"
      />
    </SideScrollRow>
  );

  return (
    <main className="page-shell app-page card-stack-page participants-page">
      {cabang && hasSeveralCabang ? (
        <TileHeader
          tile={<CompetitionTopicTile topic={primaryTopic} />}
          title={truncateText(cabang.title, 38)}
          subLine={
            readerIsEntrant
              ? words.entrantBranchSubLine(cabang.title, competitionTitle)
              : words.branchSubLine(cabang.title, competitionTitle)
          }
          backHref={competitionPath}
          backName={competitionTitle}
          language={language}
        />
      ) : (
        <TileHeader
          tile={<CompetitionTopicTile topic={primaryTopic} />}
          // The name is capped so a long title cannot push the heading across the whole page.
          title={words.heading(truncateText(competitionTitle, 38))}
          subLine={readerIsEntrant ? undefined : words.subLine}
          backHref={competitionPath}
          backName={competitionTitle}
          language={language}
        />
      )}

      {readerIsEntrant ? (
        <Feedback tone="info">{wordsIn(HOST_IS_ENTRANT_WORDS, language).notice}</Feedback>
      ) : null}

      {showsParticipationDecision && cabang && cabangSummary ? (
        <CabangParticipationPanel
          institutionSlug={institutionSlug}
          competitionId={competitionId}
          categoryId={cabang.id}
          categoryTitle={cabang.title}
          summary={{
            minimumParticipantEntries: cabangSummary.minimumParticipantEntries!,
            participantEntryCount: cabangSummary.participantEntryCount,
            state: cabangSummary.state,
            canCancel: cabangSummary.canCancel,
            canConfirmProceed: cabangSummary.canConfirmProceed,
          }}
          isFrozen={Boolean(frozenAt)}
          isOnlyCabang={categories.length === 1}
          expectedUserId={session.user.id}
        />
      ) : null}

      <section
        className="brand-band palm-block participant-summary"
        aria-label={words.summary.name}
      >
        <dl className="stat-columns">
          <div>
            <dt>{words.summary.total}</dt>
            <dd>{result.counts.total}</dd>
          </div>
          <div>
            <dt>{words.registrationStatuses.confirmed}</dt>
            <dd>{result.counts.confirmed}</dd>
          </div>
          <div>
            <dt>{words.registrationStatuses.cancelled}</dt>
            <dd>{result.counts.cancelled}</dd>
          </div>
          <div>
            <dt>{words.registrationStatuses.removed}</dt>
            <dd>{result.counts.removed}</dd>
          </div>
          {result.counts.withSubmissions === undefined ? null : (
            <div>
              <dt>{words.summary.withSubmission}</dt>
              <dd>{result.counts.withSubmissions}</dd>
            </div>
          )}
        </dl>
        {showsSummaryActions ? (
          <div className="participant-summary-actions">
            {readerIsEntrant ? null : exportArea}
            <div className="participant-summary-buttons">
              {/* Shown only on a PAID competition. A free one has no bukti transfer and never will,
                  so the link would lead every organiser who tried it to a permanently empty queue. */}
              {isPaid ? (
                <ButtonLink href={paymentsHref} variant="outline">
                  {words.paymentsLink}
                </ButtonLink>
              ) : null}
              {showsPublishAll && cabang ? (
                <CabangResultsPublishButton
                  expectedUserId={session.user.id}
                  institutionSlug={institutionSlug}
                  competitionId={competitionId}
                  categoryId={cabang.id}
                  categoryTitle={cabang.title}
                  isOnlyCabang={categories.length === 1}
                  publishWaitMessage={publishWaitMessage}
                />
              ) : null}
            </div>
          </div>
        ) : null}
      </section>

      {readerIsEntrant ? null : (
        <>
          <UnmetDocumentsSection
            entries={unmetDocumentEntries}
            eventHasStarted={eventHasStarted}
            participantsPath={path}
            language={language}
          />

          <BatchDocumentRequestForm
            expectedUserId={session.user.id}
            institutionSlug={institutionSlug}
            competitionId={competitionId}
            targets={batchTargets}
            maxBatchSize={MAX_BATCH_REGISTRATIONS}
            askingPausedUntilStart={askingPausedUntilStart}
          />
        </>
      )}

      <section className="ui-page-section participants-card" aria-label={words.listName}>
        <ParticipantsFilterForm
          path={path}
          cabang={cabangParam}
          status={status}
          type={type}
          q={q}
          payment={payment}
          documents={documents}
          reviewStatus={reviewStatus}
          rows={chosenRows}
          cabangIsPaid={cabangIsPaid}
          offersJudgingFilters={!readerIsEntrant}
        />

        {/* The one node that is already on the page when the filter changes, so a screen reader
            hears the new count. The empty state appears together with its text and is never
            announced. */}
        <p className="sr-only" role="status">
          {words.participantCount(result.pagination.totalCount)}
        </p>

        {result.pagination.totalCount === 0 && !hasActiveFilter ? (
          <EmptyState
            kind="nothing-yet"
            size="compact"
            title={words.emptyTitle}
            description={words.emptyDescription}
          />
        ) : result.pagination.totalCount === 0 ? (
          <EmptyState
            kind="no-match"
            size="compact"
            title={words.noMatchTitle}
            description={words.noMatchDescription}
            action={{ label: words.clearFilters, href: clearFiltersHref }}
          />
        ) : (
          <Table label={words.tableName} columns={columns} rows={participantRows} stacked />
        )}

        <TablePaging
          label={words.pagingName}
          className="card-list-paging"
          firstIndex={(result.pagination.page - 1) * limit}
          shownCount={result.participants.length}
          total={result.pagination.totalCount}
          page={result.pagination.page}
          totalPages={result.pagination.totalPages}
          pageSize={limit}
          address={pagingAddress}
        />
      </section>
    </main>
  );
}
