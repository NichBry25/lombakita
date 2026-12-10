import { notFound, redirect } from "next/navigation";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { ParticipantsFilterForm } from "./filter-form";
import { AccessError } from "@/server/auth/access-core";
import { requireRolePage } from "@/server/auth/page-guard";
import { getDb, type Database } from "@/server/db/client";
import { CompetitionError } from "@/server/competitions/competition-core";
import { assertInstitutionNotSuspended } from "@/server/competitions/competition-access";
import {
  getCompetitionIdentityByInstitutionAndSlug,
  loadCompetitionPricing,
} from "@/server/competitions/competition-service";
import { hasPaidCabang, isPaidCompetition } from "@/lib/competitions/paid-competition";
import { hasCompetitionStarted } from "@/lib/competitions/competition-withdrawal";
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
  type ParticipantRecord,
} from "@/server/participants/participant-service";
import {
  listDocumentRequestsForCompetition,
  listRegistrationIdsEligibleForDocumentRequest,
  listUnmetDocumentRegistrations,
} from "@/server/registration-documents/registration-document-service";
import {
  MAX_BATCH_REGISTRATIONS,
  isDocumentAskingPausedUntilStart,
} from "@/server/registration-documents/registration-document-core";
import {
  DOCUMENT_REQUEST_STATUS_LABELS,
  DOCUMENT_REQUEST_STATUS_TONES,
} from "@/lib/registration-documents/request-status";
import { BatchDocumentRequestForm, type BatchTarget } from "./batch-document-request-form";
import { UnmetDocumentsSection } from "./unmet-documents-section";
import { getParticipantRemovalPanelData } from "@/server/participants/participant-removal-service";
import type { RemovableState } from "@/components/participants/participant-removal-panel";
import { REVIEW_STATUS_LABELS } from "./review-status-labels";
import { ParticipantTeamMembers } from "./participant-team-members";
import {
  ButtonLink,
  EmptyState,
  Icon,
  Pagination,
  Table,
  TableExpandToggle,
  TableNameLink,
  TileHeader,
  type TableColumn,
  type TableRowData,
} from "@/components/ui";
import { CompetitionTopicTile } from "@/components/institution/competition-edit-frame";
import { LocalDate } from "@/components/ui/local-date";
import { formatDisplayToken } from "@/lib/text/capitalize";
import { SUSPENDED_WORKSPACE_EXPORTS_MESSAGE } from "@/lib/competitions/competition-freeze-copy";

type Props = {
  params: Promise<{ institutionSlug: string; competitionSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const REGISTRATION_STATUS_LABELS: Record<string, string> = {
  confirmed: "Dikonfirmasi",
  cancelled: "Dibatalkan",
};

const REMOVED_STATUS_LABEL = "Dihapus";

const getRegistrationStatusLabel = (status: string): string =>
  REGISTRATION_STATUS_LABELS[status] ?? formatDisplayToken(status);

const registrationStatusTone = (status: ParticipantRecord["status"]): string => {
  if (status === "confirmed") return "open";
  if (status === "cancelled") return "closed";
  return "awaiting";
};

const describeSubmission = (submission: ParticipantRecord["submission"]): string => {
  if (submission === null) return "Tidak ada";
  return "Diunggah";
};

const PARTICIPANT_COLUMNS: readonly TableColumn[] = [
  { key: "name", header: "Peserta", kind: "name" },
  { key: "type", header: "Tipe", kind: "text" },
  { key: "status", header: "Status", kind: "pill" },
  { key: "members", header: "Anggota", kind: "number" },
  { key: "submission", header: "Submission", kind: "text" },
  { key: "review", header: "Tinjauan", kind: "pill" },
  { key: "documents", header: "Dokumen", kind: "pill" },
  { key: "registeredAt", header: "Terdaftar", kind: "date" },
];

const PAYMENT_COLUMN: TableColumn = { key: "payment", header: "Pembayaran", kind: "pill" };

const PAID_CABANG_COLUMNS: readonly TableColumn[] = PARTICIPANT_COLUMNS.flatMap((column) =>
  column.key === "status" ? [column, PAYMENT_COLUMN] : [column],
);

function PaymentStateBadge({ paymentState }: { paymentState: ParticipantRecord["paymentState"] }) {
  if (paymentState === "not_required") return null;
  const isPaid = paymentState === "paid";
  return (
    <span className="status-badge" data-status={isPaid ? "open" : "awaiting"}>
      {isPaid ? "Sudah bayar" : "Belum bayar"}
    </span>
  );
}

const closeInstantOfCabang = (cabang: StoredHostedCategory): Date | null =>
  cabang.registrationEnd ? closeInstantOf(cabang.registrationEnd) : null;

// The members of the unmet list the host may still remove, by registration id. The removal route
// refuses what this does not offer, so a row missing here is only a missing button.
const loadRemovableStates = async (
  scope: { institutionId: string; competitionId: string; now: Date },
  registrationIds: string[],
  db: Database,
): Promise<Record<string, RemovableState>> => {
  const states: Record<string, RemovableState> = {};
  for (const registrationId of registrationIds) {
    const data = await getParticipantRemovalPanelData({ ...scope, registrationId }, db);
    if (data.kind === "removable") states[registrationId] = data;
  }
  return states;
};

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
  let frozenAt: Date | null;
  let primaryTopic: string | null;
  try {
    ({
      id: competitionId,
      title: competitionTitle,
      status: competitionStatus,
      registrationEndAt = null,
      eventStartAt = null,
      frozenAt = null,
      primaryTopic = null,
    } = await getCompetitionIdentityByInstitutionAndSlug(institutionSlug, competitionSlug, db));
  } catch (error) {
    if (isRedirectError(error)) throw error;
    if (error instanceof CompetitionError) notFound();
    throw error;
  }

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
  const documents = resolveParam(sp.dokumen, "all") === "missing" ? "missing" : "all";
  const page = parseInt(resolveParam(sp.page, "1"), 10);
  const limit = 20;
  const hasActiveFilter =
    status !== "all" || type !== "all" || q !== "" || payment !== "all" || documents !== "all";

  const result = await listCompetitionParticipants(
    institutionId,
    competitionId,
    {
      status: status as "all" | "confirmed" | "cancelled",
      type: type as "all" | "individual" | "team",
      categoryId,
      q: q === "" ? undefined : q,
      payment,
      documents,
      cabangIsPaid,
      page,
      limit,
    },
    db,
  );

  // One query for the whole competition, indexed by registration, so the table can show each
  // participant's document state without a per-row lookup. Only the newest request per participant
  // is displayed — the list is already ordered newest-first.
  const [documentRequests, eligibleRegistrationIds, unmetDocumentEntries] = await Promise.all([
    listDocumentRequestsForCompetition(institutionId, competitionId, { categoryId }, db),
    listRegistrationIdsEligibleForDocumentRequest(institutionId, competitionId, db, categoryId),
    listUnmetDocumentRegistrations(institutionId, competitionId, db, categoryId),
  ]);
  const eventHasStarted = hasCompetitionStarted(eventStartAt);
  const askingPausedUntilStart = isDocumentAskingPausedUntilStart(
    {
      status: competitionStatus,
      registrationEndAt: cabang ? closeInstantOfCabang(cabang) : registrationEndAt,
      eventStartAt,
    },
    new Date(),
  );
  const removableStates = await loadRemovableStates(
    { institutionId, competitionId, now: new Date() },
    unmetDocumentEntries.flatMap((entry) => entry.members.map((member) => member.registrationId)),
    db,
  );
  const latestRequestByRegistration = new Map<string, (typeof documentRequests)[number]>();
  for (const request of documentRequests) {
    if (!latestRequestByRegistration.has(request.registrationId)) {
      latestRequestByRegistration.set(request.registrationId, request);
    }
  }

  const participantLabel = (participant: ParticipantRecord): string => {
    if (participant.registrationType === "team" && participant.team) {
      return participant.team.teamName;
    }
    return participant.candidate?.displayName ?? participant.candidate?.username ?? "Peserta";
  };

  const batchTargets: BatchTarget[] = result.participants
    .filter((participant) => participant.status !== "cancelled")
    .map((participant) => ({
      registrationId: participant.registrationId,
      label: participantLabel(participant),
      isTeam: participant.registrationType === "team",
    }));

  const buildParticipantRow = (participant: ParticipantRecord): TableRowData => {
    const name = participantLabel(participant);
    const team = participant.registrationType === "team" ? participant.team : null;
    const latestRequest = latestRequestByRegistration.get(participant.registrationId);

    return {
      key: participant.registrationId,
      cells: {
        name: (
          <TableNameLink
            href={`${path}/${participant.registrationId}`}
            aria-label={`Tinjau pendaftaran ${name}`}
          >
            {name}
          </TableNameLink>
        ),
        type: participant.registrationType === "team" ? "Tim" : "Individu",
        status: (
          <span className="status-badge" data-status={registrationStatusTone(participant.status)}>
            {participant.removedByHost
              ? REMOVED_STATUS_LABEL
              : getRegistrationStatusLabel(participant.status)}
          </span>
        ),
        payment: <PaymentStateBadge paymentState={participant.paymentState} />,
        members: team ? (
          <TableExpandToggle label={`Daftar anggota ${team.teamName}`}>
            {team.activeMemberCount}
          </TableExpandToggle>
        ) : null,
        submission: describeSubmission(participant.submission),
        review: (
          <span className="status-badge">
            {REVIEW_STATUS_LABELS[participant.internalReviewStatus]}
          </span>
        ),
        documents: latestRequest ? (
          <span
            className="status-badge"
            data-status={DOCUMENT_REQUEST_STATUS_TONES[latestRequest.display.status]}
          >
            {DOCUMENT_REQUEST_STATUS_LABELS[latestRequest.display.status]}
          </span>
        ) : null,
        registeredAt: <LocalDate value={participant.registeredAt} format="shortDate" />,
      },
      band: team ? <ParticipantTeamMembers team={team} /> : undefined,
    };
  };

  const participantRows = result.participants.map(buildParticipantRow);

  const buildSearchParams = (overrides: Record<string, string>): string => {
    const p = new URLSearchParams();
    if (cabangParam) p.set("cabang", cabangParam);
    if (status !== "all") p.set("status", status);
    if (type !== "all") p.set("type", type);
    if (payment !== "all") p.set("bayar", payment);
    if (documents !== "all") p.set("dokumen", documents);
    if (q !== "") p.set("q", q);
    for (const [k, v] of Object.entries(overrides)) p.set(k, v);
    const qs = p.toString();
    return qs ? `?${qs}` : "";
  };

  const buildPageHref = (target: number): string =>
    `${path}${buildSearchParams({ page: String(target) })}`;

  const exportQuery = categoryId ? `?categoryId=${encodeURIComponent(categoryId)}` : "";
  const exportBasePath = `/api/v1/institutions/${institutionSlug}/competitions/${competitionId}/export`;
  const clearFiltersHref = cabangParam ? `${path}?cabang=${encodeURIComponent(cabangParam)}` : path;
  const cabangSummary = cabang
    ? await getCabangParticipationSummary(competitionId, cabang.id, db)
    : null;

  const showsParticipationDecision =
    cabang !== null &&
    cabangSummary !== null &&
    cabangSummary.minimumParticipantEntries !== null &&
    cabangSummary.minimumParticipantEntries >= 1;
  const showsPublishAll =
    cabang !== null && (cabangSummary === null || cabangSummary.state !== "cancelled");
  const paymentsHref = `${competitionPath}/payments${cabangParam ? `?cabang=${encodeURIComponent(cabangParam)}` : ""}`;

  return (
    <main className="page-shell app-page card-stack-page participants-page">
      {cabang && hasSeveralCabang ? (
        <TileHeader
          tile={<CompetitionTopicTile topic={primaryTopic} />}
          title={truncateText(cabang.title, 38)}
          subLine={`Cabang ${cabang.title} di ${competitionTitle}. Tinjau pendaftaran, submission, dan hasil.`}
          backHref={competitionPath}
          backName={competitionTitle}
        />
      ) : (
        <TileHeader
          tile={<CompetitionTopicTile topic={primaryTopic} />}
          // The name is capped so a long title cannot push the heading across the whole page.
          title={`Peserta ${truncateText(competitionTitle, 38)}`}
          subLine="Tinjau pendaftaran, submission, dan hasil."
          backHref={competitionPath}
          backName={competitionTitle}
        />
      )}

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

      <section className="brand-band palm-block participant-summary" aria-label="Ringkasan peserta">
        <dl className="stat-columns">
          <div>
            <dt>Total</dt>
            <dd>{result.counts.total}</dd>
          </div>
          <div>
            <dt>Dikonfirmasi</dt>
            <dd>{result.counts.confirmed}</dd>
          </div>
          <div>
            <dt>Dibatalkan</dt>
            <dd>{result.counts.cancelled}</dd>
          </div>
          <div>
            <dt>{REMOVED_STATUS_LABEL}</dt>
            <dd>{result.counts.removed}</dd>
          </div>
          <div>
            <dt>Ada submission</dt>
            <dd>{result.counts.withSubmissions}</dd>
          </div>
        </dl>
        <div className="participant-summary-actions">
          {exportsWithheld ? (
            <p className="participant-summary-withheld">
              <Icon name="lock" size="sm" aria-hidden="true" />
              {SUSPENDED_WORKSPACE_EXPORTS_MESSAGE}
            </p>
          ) : (
            <nav className="participant-summary-exports" aria-label="Ekspor data kompetisi">
              <span>Ekspor</span>
              <a
                href={`${exportBasePath}/registrants${exportQuery}`}
                download
                className="ui-button"
                data-variant="link"
                data-size="sm"
              >
                <Icon name="download" size="sm" />
                <span>Pendaftar</span>
              </a>
              <a
                href={`${exportBasePath}/submissions${exportQuery}`}
                download
                className="ui-button"
                data-variant="link"
                data-size="sm"
              >
                <Icon name="download" size="sm" />
                <span>Submission</span>
              </a>
              <a
                href={`${exportBasePath}/results${exportQuery}`}
                download
                className="ui-button"
                data-variant="link"
                data-size="sm"
              >
                <Icon name="download" size="sm" />
                <span>Hasil</span>
              </a>
            </nav>
          )}
          <div className="participant-summary-buttons">
            {/* Shown only on a PAID competition. A free one has no bukti transfer and never will,
                so the link would lead every organiser who tried it to a permanently empty queue. */}
            {isPaid ? (
              <ButtonLink href={paymentsHref} variant="outline">
                Verifikasi pembayaran
              </ButtonLink>
            ) : null}
            {showsPublishAll && cabang ? (
              <CabangResultsPublishButton
                institutionSlug={institutionSlug}
                competitionId={competitionId}
                categoryId={cabang.id}
                categoryTitle={cabang.title}
                isOnlyCabang={categories.length === 1}
              />
            ) : null}
          </div>
        </div>
      </section>

      <UnmetDocumentsSection
        entries={unmetDocumentEntries}
        eventHasStarted={eventHasStarted}
        removal={{ institutionSlug, competitionId, statesByRegistrationId: removableStates }}
      />

      <BatchDocumentRequestForm
        institutionSlug={institutionSlug}
        competitionId={competitionId}
        targets={batchTargets}
        allEligibleIds={eligibleRegistrationIds}
        maxBatchSize={MAX_BATCH_REGISTRATIONS}
        askingPausedUntilStart={askingPausedUntilStart}
      />

      <section className="page-card participants-card" aria-label="Daftar peserta">
        <ParticipantsFilterForm
          path={path}
          cabang={cabangParam}
          status={status}
          type={type}
          q={q}
          payment={payment}
          documents={documents}
          cabangIsPaid={cabangIsPaid}
        />

        {/* The one node that is already on the page when the filter changes, so a screen reader
            hears the new count. The empty state appears together with its text and is never
            announced. */}
        <p className="sr-only" role="status">
          {`${result.pagination.totalCount} peserta`}
        </p>

        {result.pagination.totalCount === 0 && !hasActiveFilter ? (
          <EmptyState
            kind="nothing-yet"
            size="compact"
            title="Belum ada peserta"
            description="Peserta akan muncul di sini setelah ada yang mendaftar."
          />
        ) : result.pagination.totalCount === 0 ? (
          <EmptyState
            kind="no-match"
            size="compact"
            title="Belum ada peserta yang cocok"
            description="Coba ubah pencarian atau filter untuk melihat peserta lain."
            action={{ label: "Bersihkan filter", href: clearFiltersHref }}
          />
        ) : (
          <Table
            label="Peserta"
            columns={cabangIsPaid ? PAID_CABANG_COLUMNS : PARTICIPANT_COLUMNS}
            rows={participantRows}
          />
        )}

        <Pagination
          page={result.pagination.page}
          totalPages={result.pagination.totalPages}
          label="Halaman peserta"
          hrefFor={buildPageHref}
        />
      </section>
    </main>
  );
}
