import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { AccessError } from "@/server/auth/access-core";
import { requireRolePage } from "@/server/auth/page-guard";
import { getDb } from "@/server/db/client";
import { CompetitionError } from "@/server/competitions/competition-core";
import { getCompetitionIdentityByInstitutionAndSlug } from "@/server/competitions/competition-service";
import {
  loadHostedCategories,
  resolveRequestedCabang,
} from "@/server/competitions/hosted-cabang-store";
import { requireAdminInstitutionBySlug } from "@/server/institution-members/member-service";
import { loadOrganiserPaymentQueue } from "@/server/finance/organiser-payment-review";
import { OrganiserPaymentQueue } from "@/components/finance/organiser-payment-queue";
import { TablePaging } from "@/components/dashboard/table-parts";
import { EmptyState, TileHeader } from "@/components/ui";
import { pageSizeOf, ROWS_KEY } from "@/lib/pagination/page-size";
import { keptAddressValues, PAGE_KEY } from "@/lib/pagination/paging-address";
import { CompetitionTopicTile } from "@/components/institution/competition-topic-tile";
import { wordsIn } from "@/lib/language/words";
import { PROOF_CHECK_WORDS } from "@/lib/language/words/proof-check-words";
import { readRequestLanguage } from "@/server/language/request-language";
import { PaymentQueueControls } from "./payment-queue-controls";
import {
  filterPaymentProofs,
  hasPaymentQueueFilters,
  PAYMENT_QUEUE_PAGE_SIZE,
  pageOfPaymentProofs,
  paymentQueueHref,
  readPaymentQueueFilters,
} from "./payment-queue-filters";

type Props = {
  params: Promise<{ institutionSlug: string; competitionSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata(): Promise<Metadata> {
  const language = await readRequestLanguage();
  const { title, description } = wordsIn(PROOF_CHECK_WORDS, language);
  return { title, description };
}

/**
 * The organiser's bukti transfer queue for one competition.
 *
 * THREE SEPARATE GATES, in this order, and none of them is redundant. `requireRolePage` establishes
 * that a recruiter is signed in. `requireAdminInstitutionBySlug` establishes that this recruiter
 * administers THIS institution. A recruiter elsewhere is not one here. The tenant scope inside
 * `loadOrganiserPaymentQueue` then establishes that the competition belongs to that institution,
 * which the first two cannot answer: an owner of institution D asking for institution A's
 * competition passes both of them.
 *
 * The read is scoped in the query rather than filtered afterwards, so a foreign competition yields
 * an EMPTY queue rather than a refusal. A refusal would confirm the competition exists.
 */
export default async function CompetitionPaymentsPage({ params, searchParams }: Props) {
  const { institutionSlug, competitionSlug } = await params;
  const sp = await searchParams;

  const path = `/institution/${institutionSlug}/competitions/${competitionSlug}/payments`;
  const session = await requireRolePage("recruiter", { callbackPath: path });

  const db = getDb();
  let institutionId: string;
  try {
    ({ institutionId } = await requireAdminInstitutionBySlug(
      session.user.id,
      institutionSlug.trim().toLowerCase(),
      db,
    ));
  } catch (error) {
    if (error instanceof AccessError && error.code === "account_state_unavailable") throw error;
    if (error instanceof AccessError) redirect("/");
    throw error;
  }

  let competitionId: string;
  let competitionTitle: string;
  let primaryTopic: string | null;
  try {
    ({
      id: competitionId,
      title: competitionTitle,
      primaryTopic,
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
  const cabang = categories.find((category) => category.id === categoryId);
  const namesCabang = cabang !== undefined && categories.length > 1;

  const proofs = await loadOrganiserPaymentQueue(institutionId, competitionId, db, categoryId);
  // Counted over the whole queue, so Cari and Status never change how much work is waiting.
  const awaitingCount = proofs.filter((proof) => proof.status === "pending_review").length;

  const language = await readRequestLanguage();
  const words = wordsIn(PROOF_CHECK_WORDS, language);

  const cabangParam = namesCabang ? cabang.id : null;
  const filters = readPaymentQueueFilters(sp);
  // The queue of one competition is read whole and narrowed here. The read is already scoped to
  // this institution's competition, so filtering it cannot widen what the page shows.
  const matching = filterPaymentProofs(
    proofs.map((proof) => ({ ...proof, payerName: proof.payer.displayName })),
    filters,
  );
  const pageSize = pageSizeOf(sp[ROWS_KEY], PAYMENT_QUEUE_PAGE_SIZE);
  const shown = pageOfPaymentProofs(matching, filters.page, pageSize);
  const filtering = hasPaymentQueueFilters(filters);

  return (
    <main className="page-shell app-page card-stack-page payments-page">
      <TileHeader
        tile={<CompetitionTopicTile topic={primaryTopic} />}
        title={words.title}
        subLine={
          namesCabang ? words.cabangOfCompetition(cabang.title, competitionTitle) : competitionTitle
        }
        backHref={competitionPath}
        backName={competitionTitle}
        language={language}
        endLink={{
          href: namesCabang
            ? `${competitionPath}/participants?cabang=${encodeURIComponent(cabang.id)}`
            : `${competitionPath}/participants`,
          label: words.participantsLink,
          icon: "users",
        }}
      />

      <section className="brand-band palm-block payments-summary" aria-label={words.summaryName}>
        {awaitingCount > 0 ? (
          <p className="payments-summary-count">
            <span className="data-text">{awaitingCount}</span>
            {words.awaitingTail(awaitingCount)}
          </p>
        ) : null}
        <p className="payments-summary-instruction">{words.compareBeforeDeciding}</p>
      </section>

      {proofs.length > 0 ? (
        <PaymentQueueControls path={path} cabang={cabangParam} filters={filters} />
      ) : null}

      {proofs.length > 0 && matching.length === 0 ? (
        <section className="page-card">
          <EmptyState
            kind="no-match"
            size="compact"
            title={words.noMatchTitle}
            description={words.noMatchDescription}
            action={{
              label: words.clearFilters,
              href: paymentQueueHref(path, cabangParam, {
                q: "",
                status: null,
                page: 1,
                rows: filters.rows,
              }),
            }}
          />
        </section>
      ) : (
        <OrganiserPaymentQueue
          expectedUserId={session.user.id}
          institutionSlug={institutionSlug}
          competitionId={competitionId}
          proofs={shown.items.map((proof) => ({
            proofId: proof.proofId,
            status: proof.status,
            submittedAt: proof.submittedAt.toISOString(),
            originalFileName: proof.originalFileName,
            fileSizeBytes: proof.fileSizeBytes,
            owedAmount: proof.owedAmount,
            currency: proof.currency,
            dueAt: proof.dueAt?.toISOString() ?? null,
            payerDisplayName: proof.payer.displayName,
            sentByDisplayName: proof.sentBy.displayName,
            priorAttempts: proof.priorAttempts,
            firstProofSubmittedAt: proof.firstProofSubmittedAt?.toISOString() ?? null,
            wasRejectedBefore: proof.wasRejectedBefore,
            rejectionReason: proof.rejectionReason,
            resubmissionAllowed: proof.resubmissionAllowed,
          }))}
        />
      )}

      <TablePaging
        label={words.pagingName}
        className="card-list-paging"
        firstIndex={(shown.page - 1) * pageSize}
        shownCount={shown.items.length}
        total={matching.length}
        page={shown.page}
        totalPages={shown.totalPages}
        pageSize={pageSize}
        address={{
          path,
          kept: keptAddressValues(sp, [PAGE_KEY, ROWS_KEY]),
          defaultPageSize: PAYMENT_QUEUE_PAGE_SIZE,
        }}
      />
      {filtering ? (
        <p className="sr-only" role="status">
          {words.matchCount(matching.length)}
        </p>
      ) : null}
    </main>
  );
}
