import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/finance/ops-payment-review");

import {
  and,
  asc,
  countDistinct,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  max,
  ne,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb, type Database } from "@/server/db/client";
import { containsPattern } from "@/server/db/like-pattern";
import { fieldsMatchQuery, searchWordsOf } from "@/lib/text/search-match";
import { paymentOwedAmountSql } from "@/server/finance/payment-owed-amount";
import {
  candidateProfiles,
  competitionRegistrations,
  competitions,
  financeManualPaymentProofs,
  financePayments,
  institutions,
  users,
} from "@/server/db/schema";
import {
  IN_FLIGHT_PROOF_STATUSES,
  type ManualPaymentProofStatus,
} from "@/lib/finance/payment-model";

// WHAT THE ESCAPE HATCH CAN SEE.
//
// DEC-0132 blocks an organiser's unpublish while money is in flight. Rejecting or voiding a
// transfer is the way out, and a verified transfer keeps the block for good. A list nobody can
// find is no way out, so this read puts the blocked competitions in front of the operator rather
// than making them know an id.
//
// THE LIST IS BUILT FROM `IN_FLIGHT_PROOF_STATUSES`, the same exported constant
// `hasCompetitionPaymentInFlight` uses to raise the block. Re-deriving "in flight" here with a
// second status list is how a surface ends up showing a set that is narrower than the set it is
// supposed to unblock, and the competition missing from the list is precisely the one nobody can
// rescue. One fact, one place.
//
// Cross-tenant by design and NOT a leak: finance_ops handles payments from every institution, and
// every page under /finance is gated on it plus the operational MFA challenge.
//
// TWO LISTS, TWO DIFFERENT QUESTIONS. The blocked list answers "which competitions cannot be
// withdrawn"; `loadOpsBarredProofs` answers "which payers cannot move". They are read separately
// because a barred proof blocks nothing (it is decided) and folding it into the in-flight
// constant would change the unpublish guard while pretending to change a page.

export type OpsInFlightProof = {
  proofId: string;
  paymentId: string;
  status: ManualPaymentProofStatus;
  submittedAt: Date;
  /** The value `resubmission_count` holds now. Attempt 0 is the first submission. */
  attempt: number;
  owedAmount: number;
  currency: string;
  dueAt: Date | null;
  payerDisplayName: string;
  /** The member who sent the proof, which for a team's payment need not be the payer. */
  sentByDisplayName: string;
  /**
   * Whether THIS proof can be voided.
   *
   * A verified proof cannot: the ledger already carries a `succeeded` event and reversing it is a
   * different action this surface does not own. Every other row in this list is pending, so the
   * flag is only ever false on the verified ones. Resolved here rather than in the component so the
   * control is WITHHELD on the rows that would be refused, instead of rendered and then refused.
   */
  voidable: boolean;
};

/** A payer the organiser barred, whom only a void can release. */
export type OpsBarredProof = {
  proofId: string;
  paymentId: string;
  submittedAt: Date;
  attempt: number;
  /** The organiser's stated reason for the refusal, shown so the operator rules on the same facts. */
  rejectionReason: string | null;
  owedAmount: number;
  currency: string;
  dueAt: Date | null;
  payerDisplayName: string;
  sentByDisplayName: string;
  competitionTitle: string;
  institutionName: string;
  institutionSlug: string;
};

// One page of a list, narrowed to the rows whose competition, institution or payer holds every
// typed word.
export type OpsListView = { query?: string; page?: number; pageSize?: number };

export const OPS_LIST_PAGE_SIZE = 20;

const pageSizeOfView = (view: OpsListView): number => view.pageSize ?? OPS_LIST_PAGE_SIZE;

const offsetOf = (view: OpsListView): number =>
  (Math.max(1, view.page ?? 1) - 1) * pageSizeOfView(view);

// The words an operator types for a support request: the competition, its institution and the payer.
const proofSearchCondition = (query: string | undefined): SQL | undefined => {
  const haystack = sql`lower(concat_ws(' ', ${competitions.title}, ${institutions.displayName}, replace(${institutions.slug}, '-', ' '), ${candidateProfiles.fullName}, ${users.username}))`;
  const conditions = searchWordsOf(query ?? "").map(
    (word) => sql`${haystack} LIKE ${containsPattern(word)}`,
  );
  return conditions.length > 0 ? and(...conditions) : undefined;
};

const blockedProofCondition = (view: OpsListView): SQL | undefined =>
  and(
    inArray(financeManualPaymentProofs.status, [...IN_FLIGHT_PROOF_STATUSES]),
    // The same `gross_amount > 0` the block carries. A zero-priced payment cannot strand
    // anybody, so it never raises the block and must not appear as though it had.
    gt(financePayments.grossAmount, 0),
    proofSearchCondition(view.query),
  );

const barredProofCondition = (view: OpsListView): SQL | undefined =>
  and(
    eq(financeManualPaymentProofs.status, "rejected"),
    eq(financeManualPaymentProofs.resubmissionAllowed, false),
    ne(competitionRegistrations.status, "cancelled"),
    gt(financePayments.grossAmount, 0),
    proofSearchCondition(view.query),
  );

export type OpsBlockedCompetition = {
  competitionId: string;
  title: string;
  slug: string;
  institutionId: string;
  institutionName: string;
  institutionSlug: string;
  /**
   * The operator's cancellation refuses anything but `published`, and refuses a competition on
   * this list for as long as a transfer on it is in flight.
   */
  status: string;
  proofs: OpsInFlightProof[];
};

/**
 * Every competition currently held open by an in-flight bukti transfer, newest proof first.
 *
 * Grouped by competition because an operator resolving a competition's transfers needs to see all
 * of them together: the competition can be withdrawn only once none of them is in flight.
 */
// The competitions of one page, the one with the newest held transfer first.
const selectBlockedCompetitionIdsOnPage = async (
  db: Database,
  view: OpsListView,
): Promise<string[]> => {
  const newestProofAt = max(financeManualPaymentProofs.submittedAt);
  const rows = await db
    .select({ id: competitions.id, newestProofAt })
    .from(financeManualPaymentProofs)
    .innerJoin(financePayments, eq(financePayments.id, financeManualPaymentProofs.paymentId))
    .innerJoin(competitions, eq(competitions.id, financeManualPaymentProofs.competitionId))
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .innerJoin(users, eq(users.id, financePayments.payerUserId))
    .leftJoin(candidateProfiles, eq(candidateProfiles.userId, financePayments.payerUserId))
    .where(blockedProofCondition(view))
    .groupBy(competitions.id)
    .orderBy(desc(newestProofAt), competitions.id)
    .limit(pageSizeOfView(view))
    .offset(offsetOf(view));
  return rows.map((row) => row.id);
};

/** How many competitions and held transfers the blocked list holds, for its pages and its badge. */
export const countOpsBlockedCompetitions = async (
  view: OpsListView = {},
  db: Database = getDb(),
): Promise<{ competitions: number; proofs: number }> => {
  const [row] = await db
    .select({ competitions: countDistinct(competitions.id), proofs: count() })
    .from(financeManualPaymentProofs)
    .innerJoin(financePayments, eq(financePayments.id, financeManualPaymentProofs.paymentId))
    .innerJoin(competitions, eq(competitions.id, financeManualPaymentProofs.competitionId))
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .innerJoin(users, eq(users.id, financePayments.payerUserId))
    .leftJoin(candidateProfiles, eq(candidateProfiles.userId, financePayments.payerUserId))
    .where(blockedProofCondition(view));
  return { competitions: row?.competitions ?? 0, proofs: row?.proofs ?? 0 };
};

/**
 * One page of the competitions held open by an in-flight transfer. A competition the search
 * finds keeps every one of its held transfers, because it can be withdrawn only once none is left.
 */
export const loadOpsBlockedCompetitions = async (
  db: Database = getDb(),
  view: OpsListView = {},
): Promise<OpsBlockedCompetition[]> => {
  const competitionIdsOnPage = await selectBlockedCompetitionIdsOnPage(db, view);
  if (competitionIdsOnPage.length === 0) return [];
  const senderUser = alias(users, "proof_sender_user");
  const senderProfile = alias(candidateProfiles, "proof_sender_profile");

  const rows = await db
    .select({
      proofId: financeManualPaymentProofs.id,
      paymentId: financeManualPaymentProofs.paymentId,
      status: financeManualPaymentProofs.status,
      submittedAt: financeManualPaymentProofs.submittedAt,
      attempt: financeManualPaymentProofs.resubmissionCount,
      owedAmount: paymentOwedAmountSql,
      currency: financePayments.currency,
      dueAt: financePayments.dueAt,
      username: users.username,
      fullName: candidateProfiles.fullName,
      senderUsername: senderUser.username,
      senderFullName: senderProfile.fullName,
      competitionId: competitions.id,
      title: competitions.title,
      slug: competitions.slug,
      competitionStatus: competitions.status,
      institutionId: institutions.id,
      institutionName: institutions.displayName,
      institutionSlug: institutions.slug,
    })
    .from(financeManualPaymentProofs)
    .innerJoin(financePayments, eq(financePayments.id, financeManualPaymentProofs.paymentId))
    .innerJoin(competitions, eq(competitions.id, financeManualPaymentProofs.competitionId))
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .innerJoin(users, eq(users.id, financePayments.payerUserId))
    .leftJoin(candidateProfiles, eq(candidateProfiles.userId, financePayments.payerUserId))
    .innerJoin(senderUser, eq(senderUser.id, financeManualPaymentProofs.submittedByUserId))
    .leftJoin(senderProfile, eq(senderProfile.userId, financeManualPaymentProofs.submittedByUserId))
    .where(
      and(
        blockedProofCondition({}),
        inArray(financeManualPaymentProofs.competitionId, competitionIdsOnPage),
      ),
    )
    .orderBy(desc(financeManualPaymentProofs.submittedAt));

  const byCompetition = new Map<string, OpsBlockedCompetition>();

  for (const row of rows) {
    let entry = byCompetition.get(row.competitionId);

    if (!entry) {
      entry = {
        competitionId: row.competitionId,
        title: row.title,
        slug: row.slug,
        institutionId: row.institutionId,
        institutionName: row.institutionName,
        institutionSlug: row.institutionSlug,
        status: row.competitionStatus,
        proofs: [],
      };
      byCompetition.set(row.competitionId, entry);
    }

    entry.proofs.push({
      proofId: row.proofId,
      paymentId: row.paymentId,
      status: row.status,
      submittedAt: row.submittedAt,
      attempt: row.attempt,
      owedAmount: row.owedAmount,
      currency: row.currency,
      dueAt: row.dueAt,
      // The email is deliberately absent, as it is on the organiser's queue: an operator ruling on
      // a transfer needs to know whose it is, not how to contact them outside the platform.
      payerDisplayName: row.fullName ?? row.username,
      sentByDisplayName: row.senderFullName ?? row.senderUsername,
      voidable: row.status === "pending_review",
    });
  }

  // The page was chosen newest proof first, then by id. The rows above order only by time, so
  // competitions whose newest proofs tie would otherwise come back in an order the page did not pick.
  return competitionIdsOnPage.flatMap((competitionId) => byCompetition.get(competitionId) ?? []);
};

/**
 * Payers the organiser barred from trying again, the population the void's second arm exists for.
 *
 * A SEPARATE READ FROM THE BLOCKED LIST, on purpose. `IN_FLIGHT_PROOF_STATUSES` answers "what is
 * holding this competition open", and a barred proof holds nothing open: it is decided, the
 * organiser can unpublish freely, and widening that constant to include it would silently change
 * the DEC-0132 unpublish guard as a side effect of adding a list to a page.
 *
 * These two lists exist for opposite reasons. The first is a competition that cannot be withdrawn;
 * this one is a person who cannot move. Without it the operator's only route to a barred proof is
 * to know its id, which is the hatch-only-its-author-can-open problem this page was built to solve.
 *
 * Scoped to registrations that are still live. Once the sweep has cancelled the registration the
 * lane is shut, a resubmission would be refused anyway, and offering the void there would be a
 * control that resolves nothing.
 *
 * Payers of a frozen competition come after all others, because no time runs for them. Within each
 * group the nearest deadline comes first, because a void can release the payer only until then.
 */
export const loadOpsBarredProofs = async (
  db: Database = getDb(),
  view: OpsListView = {},
): Promise<OpsBarredProof[]> => {
  const senderUser = alias(users, "proof_sender_user");
  const senderProfile = alias(candidateProfiles, "proof_sender_profile");

  const rows = await db
    .select({
      proofId: financeManualPaymentProofs.id,
      paymentId: financeManualPaymentProofs.paymentId,
      submittedAt: financeManualPaymentProofs.submittedAt,
      attempt: financeManualPaymentProofs.resubmissionCount,
      rejectionReason: financeManualPaymentProofs.rejectionReason,
      owedAmount: paymentOwedAmountSql,
      currency: financePayments.currency,
      dueAt: financePayments.dueAt,
      username: users.username,
      fullName: candidateProfiles.fullName,
      senderUsername: senderUser.username,
      senderFullName: senderProfile.fullName,
      competitionTitle: competitions.title,
      institutionName: institutions.displayName,
      institutionSlug: institutions.slug,
    })
    .from(financeManualPaymentProofs)
    .innerJoin(financePayments, eq(financePayments.id, financeManualPaymentProofs.paymentId))
    .innerJoin(
      competitionRegistrations,
      eq(competitionRegistrations.id, financePayments.competitionRegistrationId),
    )
    .innerJoin(competitions, eq(competitions.id, financeManualPaymentProofs.competitionId))
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .innerJoin(users, eq(users.id, financePayments.payerUserId))
    .leftJoin(candidateProfiles, eq(candidateProfiles.userId, financePayments.payerUserId))
    .innerJoin(senderUser, eq(senderUser.id, financeManualPaymentProofs.submittedByUserId))
    .leftJoin(senderProfile, eq(senderProfile.userId, financeManualPaymentProofs.submittedByUserId))
    .where(barredProofCondition(view))
    .orderBy(
      asc(isNotNull(competitions.frozenAt)),
      asc(financePayments.dueAt),
      financeManualPaymentProofs.id,
    )
    .limit(pageSizeOfView(view))
    .offset(offsetOf(view));

  return rows.map((row) => ({
    proofId: row.proofId,
    paymentId: row.paymentId,
    submittedAt: row.submittedAt,
    attempt: row.attempt,
    rejectionReason: row.rejectionReason,
    owedAmount: row.owedAmount,
    currency: row.currency,
    dueAt: row.dueAt,
    payerDisplayName: row.fullName ?? row.username,
    sentByDisplayName: row.senderFullName ?? row.senderUsername,
    competitionTitle: row.competitionTitle,
    institutionName: row.institutionName,
    institutionSlug: row.institutionSlug,
  }));
};

/** How many barred payers the list holds, for its pages and its badge. */
export const countOpsBarredProofs = async (
  view: OpsListView = {},
  db: Database = getDb(),
): Promise<number> => {
  const [row] = await db
    .select({ proofs: count() })
    .from(financeManualPaymentProofs)
    .innerJoin(financePayments, eq(financePayments.id, financeManualPaymentProofs.paymentId))
    .innerJoin(
      competitionRegistrations,
      eq(competitionRegistrations.id, financePayments.competitionRegistrationId),
    )
    .innerJoin(competitions, eq(competitions.id, financeManualPaymentProofs.competitionId))
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .innerJoin(users, eq(users.id, financePayments.payerUserId))
    .leftJoin(candidateProfiles, eq(candidateProfiles.userId, financePayments.payerUserId))
    .where(barredProofCondition(view));
  return row?.proofs ?? 0;
};

export type OpsPaymentSearchSuggestion = {
  kind: "Lomba" | "Peserta";
  label: string;
  detail: string;
};

const SUGGESTION_LIMIT = 8;

/**
 * What the search on the held payments page offers while an operator types: the competitions and
 * the payers of both lists whose words match, each once.
 */
export const suggestOpsPaymentSearches = async (
  query: string,
  db: Database = getDb(),
): Promise<OpsPaymentSearchSuggestion[]> => {
  const view = { query, page: 1 };
  const [blocked, barred] = await Promise.all([
    loadOpsBlockedCompetitions(db, view),
    loadOpsBarredProofs(db, view),
  ]);
  const candidates: OpsPaymentSearchSuggestion[] = [
    ...blocked.map((entry) => ({
      kind: "Lomba" as const,
      label: entry.title,
      detail: entry.institutionSlug,
    })),
    ...barred.map((proof) => ({
      kind: "Lomba" as const,
      label: proof.competitionTitle,
      detail: proof.institutionSlug,
    })),
    ...blocked.flatMap((entry) =>
      entry.proofs.map((proof) => ({
        kind: "Peserta" as const,
        label: proof.payerDisplayName,
        detail: entry.title,
      })),
    ),
    ...barred.map((proof) => ({
      kind: "Peserta" as const,
      label: proof.payerDisplayName,
      detail: proof.competitionTitle,
    })),
  ];
  const seen = new Set<string>();
  return candidates
    .filter((candidate) => fieldsMatchQuery([candidate.label, candidate.detail], query))
    .filter((candidate) => {
      const key = `${candidate.kind}:${candidate.label}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, SUGGESTION_LIMIT);
};
