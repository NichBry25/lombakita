import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import {
  assertCompetitionAccess,
  assertCompetitionIsHosted,
  competitionNotHostedError,
  MEMBER_ROLES,
  type CompetitionRow,
  type CompetitionRowForResponse,
} from "@/server/competitions/competition-access";
import { CompetitionError } from "@/server/competitions/competition-core";
import { transitionCompetitionStatus } from "@/server/competitions/competition-service";
import { listPaidHostedWaves } from "@/server/competitions/hosted-cabang-store";
import {
  assertShownFeeTermsEqualStored,
  type PaidPublishOptions,
} from "@/server/competitions/paid-consent-terms";
import { getDb, type Database } from "@/server/db/client";
import { requireFeeRuleInForce } from "@/server/finance/fee-rule-service";
import {
  candidateProfiles,
  competitions,
  hostCheckFeeConsents,
  hostOrganizationEmails,
  institutionAuditLogs,
  institutionMemberships,
  institutions,
  recruiterVerificationSubmissions,
  users,
  type InstitutionMembershipRole,
} from "@/server/db/schema";
import {
  GONE_DRAFT_CLOSE_REASON,
  isLiveDraft,
  liveDraftOfCheck,
  lockCompetitionRow,
  runsInstitutionOfCompetition,
  WITHDRAWN_BY_HOST_CLOSE_REASON,
} from "@/server/host-trust/host-check-drafts";
import { isNeverOrganizationEmailDomain } from "@/server/host-trust/email-domain";
import {
  trustHostInTransaction,
  wouldTrustHostAutomatically,
} from "@/server/host-trust/host-trust-service";
import { isHostTrustRemoved, isPublishTrustSatisfied } from "@/server/host-trust/publish-trust";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/host-trust/host-check-service");

export type HostCheckStateName =
  | "not_needed"
  | "needed"
  | "pending"
  | "pending_other_draft"
  | "turned_down";

// What the publish control says about the caller's host check for one draft. trustRemoved marks a
// needed check of an account whose trust staff removed.
export type HostCheckReadout = {
  state: HostCheckStateName;
  competitionTitle?: string;
  guidelineItem?: string;
  note?: string;
  trustRemoved?: true;
};

export type OpenedHostCheck = { id: string; status: "pending_review"; submittedAt: Date };

export type PublishPressResult =
  | { outcome: "published"; competition: CompetitionRowForResponse }
  | { outcome: "host_check_opened"; hostCheck: OpenedHostCheck; consentCarried: boolean };

export type HostStatusName = "trusted" | "pending" | "trust_removed" | "not_trusted";

// What the host dashboard says about the account's own trust. runsTrustedWorkspace is set for an
// untrusted account that runs a workspace where its press publishes at once. organizationEmailConfirmed
// is set for an untrusted account that already holds a confirmed Email organisasi.
export type HostStatus = {
  state: HostStatusName;
  competitionTitle?: string;
  runsTrustedWorkspace?: true;
  organizationEmailConfirmed?: true;
};

type HostCheckContact = { fullName: string; mobileNumber: string };

type OpenHostCheckRow = { id: string; competitionId: string | null; submittedAt: Date };

const OPEN_STATUSES = ["draft", "pending_review"] as const;
const REQUEST_WITHOUT_DRAFT_CLOSE_REASON = "Ditutup karena alur penyelenggara berubah.";

// An open row without competition_id is not a host check, because every host check names its
// draft. It is closed the way migration 0071 closes such rows, so it cannot hold the one open row
// the account may have.
const closeOpenRequestsWithoutDraft = async (tx: Database, userId: string): Promise<void> => {
  await tx
    .update(recruiterVerificationSubmissions)
    .set({
      status: "rejected",
      rejectionReason: REQUEST_WITHOUT_DRAFT_CLOSE_REASON,
      resubmissionAllowed: false,
      reviewedAt: sql`now()`,
    })
    .where(
      and(
        eq(recruiterVerificationSubmissions.userId, userId),
        inArray(recruiterVerificationSubmissions.status, [...OPEN_STATUSES]),
        isNull(recruiterVerificationSubmissions.competitionId),
      ),
    );
};

// A check whose draft was deleted or is no longer a draft can never publish it, so it is closed
// here and never blocks a press on another draft. It names no guideline item, so it never reads as
// a turn-down.
const closeOpenChecksWithoutLiveDraft = async (tx: Database, userId: string): Promise<void> => {
  await tx
    .update(recruiterVerificationSubmissions)
    .set({
      status: "rejected",
      rejectionReason: GONE_DRAFT_CLOSE_REASON,
      resubmissionAllowed: false,
      reviewedAt: sql`now()`,
    })
    .where(
      and(
        eq(recruiterVerificationSubmissions.userId, userId),
        inArray(recruiterVerificationSubmissions.status, [...OPEN_STATUSES]),
        isNotNull(recruiterVerificationSubmissions.competitionId),
        notExists(liveDraftOfCheck(tx)),
      ),
    );
};

// A host check carries the name and phone of sign-up, or else those of the account's newest
// earlier host request, so staff can reach the person they judge.
const readHostCheckContactOrRefuse = async (
  tx: Database,
  userId: string,
): Promise<HostCheckContact> => {
  const [profile] = await tx
    .select({ fullName: candidateProfiles.fullName, mobileNumber: candidateProfiles.phoneNumber })
    .from(candidateProfiles)
    .where(eq(candidateProfiles.userId, userId))
    .limit(1);
  if (profile) return profile;

  const [earlierRequest] = await tx
    .select({
      fullName: recruiterVerificationSubmissions.fullName,
      mobileNumber: recruiterVerificationSubmissions.mobileNumber,
    })
    .from(recruiterVerificationSubmissions)
    .where(eq(recruiterVerificationSubmissions.userId, userId))
    .orderBy(
      desc(recruiterVerificationSubmissions.submittedAt),
      desc(recruiterVerificationSubmissions.id),
    )
    .limit(1);
  if (earlierRequest) return earlierRequest;

  throw new CompetitionError(
    "host_check_contact_missing",
    422,
    "A host check needs a name and a phone number, and this account has neither",
  );
};

const insertOpenHostCheck = async (
  tx: Database,
  userId: string,
  competitionId: string,
  contact: HostCheckContact,
): Promise<OpenedHostCheck | null> => {
  const [inserted] = await tx
    .insert(recruiterVerificationSubmissions)
    .values({ userId, competitionId, ...contact, status: "pending_review" })
    .onConflictDoNothing()
    .returning({
      id: recruiterVerificationSubmissions.id,
      submittedAt: recruiterVerificationSubmissions.submittedAt,
    });
  if (!inserted) return null;
  return { id: inserted.id, status: "pending_review", submittedAt: inserted.submittedAt };
};

const readOpenHostCheck = async (
  tx: Database,
  userId: string,
): Promise<OpenHostCheckRow | null> => {
  const [open] = await tx
    .select({
      id: recruiterVerificationSubmissions.id,
      competitionId: recruiterVerificationSubmissions.competitionId,
      submittedAt: recruiterVerificationSubmissions.submittedAt,
    })
    .from(recruiterVerificationSubmissions)
    .where(
      and(
        eq(recruiterVerificationSubmissions.userId, userId),
        inArray(recruiterVerificationSubmissions.status, [...OPEN_STATUSES]),
      ),
    )
    .limit(1);
  return open ?? null;
};

// The title of another draft is given only while the caller still runs its institution as owner or
// staff, so a person who left a workspace does not keep reading its drafts.
const readTitleOfDraftTheActorRuns = async (
  db: Database,
  actorUserId: string,
  competitionId: string,
): Promise<string | null> => {
  const [draft] = await db
    .select({ title: competitions.title })
    .from(competitions)
    .innerJoin(institutionMemberships, runsInstitutionOfCompetition(actorUserId))
    .where(eq(competitions.id, competitionId))
    .limit(1);
  return draft?.title ?? null;
};

// The check that already waits on this draft, opened by any account and other than exceptCheckId.
// A second owner or staff member who presses publish is answered with it, so one draft never holds
// two pending checks.
const readPendingCheckOnLiveDraft = async (
  tx: Database,
  competitionId: string,
  exceptCheckId: string | null,
): Promise<OpenedHostCheck | null> => {
  const [pending] = await tx
    .select({
      id: recruiterVerificationSubmissions.id,
      submittedAt: recruiterVerificationSubmissions.submittedAt,
    })
    .from(recruiterVerificationSubmissions)
    .innerJoin(competitions, eq(competitions.id, recruiterVerificationSubmissions.competitionId))
    .where(
      and(
        eq(recruiterVerificationSubmissions.competitionId, competitionId),
        eq(recruiterVerificationSubmissions.status, "pending_review"),
        exceptCheckId === null ? undefined : ne(recruiterVerificationSubmissions.id, exceptCheckId),
        isLiveDraft,
      ),
    )
    .orderBy(
      asc(recruiterVerificationSubmissions.submittedAt),
      asc(recruiterVerificationSubmissions.id),
    )
    .limit(1);
  if (!pending) return null;
  return { id: pending.id, status: "pending_review", submittedAt: pending.submittedAt };
};

const refuseOpenCheckOnOtherDraft = async (
  tx: Database,
  actorUserId: string,
  otherCompetitionId: string | null,
): Promise<never> => {
  const title =
    otherCompetitionId === null
      ? null
      : await readTitleOfDraftTheActorRuns(tx, actorUserId, otherCompetitionId);
  throw new CompetitionError(
    "host_check_pending_other_draft",
    409,
    "Another draft of this account is waiting for its host check",
    title === null ? undefined : { pendingCompetitionTitle: title },
  );
};

// Two presses at the same moment both read no pending check before their insert, and the unique
// index is per account. The lock taken after the insert serialises them, so a check that is visible
// here other than this transaction's own committed first and wins: this row is deleted and the
// winner is returned. Its submitted_at is the start of its transaction, so it does not tell which
// committed first.
const keepOnlyOneCheckOnDraft = async (
  tx: Database,
  competitionId: string,
  ownCheck: OpenedHostCheck,
): Promise<OpenedHostCheck> => {
  const winner = await readPendingCheckOnLiveDraft(tx, competitionId, ownCheck.id);
  if (!winner) return ownCheck;

  await tx
    .delete(recruiterVerificationSubmissions)
    .where(eq(recruiterVerificationSubmissions.id, ownCheck.id));
  return winner;
};

type HostCheckPress = {
  actorUserId: string;
  actorRole: InstitutionMembershipRole;
  institutionId: string;
  competitionId: string;
};

// The fee consent of the account that pressed, stored with the check it opened. Called only for this
// press's own new check, so a press that meets an existing check stores nothing. The terms shown
// are compared with the waves and the rule read here, so a row holds only what that account saw.
const storeFeeConsentWithCheck = async (
  tx: Database,
  press: HostCheckPress,
  checkId: string,
  options: PaidPublishOptions,
): Promise<boolean> => {
  if (options.feeDisclosureAcknowledged !== true || options.shownFeeTerms === undefined) {
    return false;
  }
  const waves = await listPaidHostedWaves(tx, press.competitionId);
  if (waves.length === 0) return false;

  const rule = await requireFeeRuleInForce(press.institutionId, new Date(), tx);
  assertShownFeeTermsEqualStored(options.shownFeeTerms, rule, waves);
  await tx.insert(hostCheckFeeConsents).values(
    waves.map((wave) => ({
      checkId,
      competitionId: press.competitionId,
      categoryId: wave.categoryId,
      wavePosition: wave.wavePosition,
      feeRuleId: rule.id,
      feeBasisPoints: rule.basisPoints,
      feeFlatAmount: rule.flatAmount,
      feeAmount: wave.amount,
      consentedByUserId: press.actorUserId,
      consentedByRole: press.actorRole,
    })),
  );
  return true;
};

// One transaction, so a refusal anywhere in it also rolls back the closes before it.
const openHostCheck = async (
  press: HostCheckPress,
  db: Database,
  options: PaidPublishOptions,
): Promise<{ hostCheck: OpenedHostCheck; consentCarried: boolean }> =>
  db.transaction(async (tx) => {
    const { actorUserId, competitionId } = press;
    const contact = await readHostCheckContactOrRefuse(tx, actorUserId);
    await closeOpenRequestsWithoutDraft(tx, actorUserId);
    await closeOpenChecksWithoutLiveDraft(tx, actorUserId);

    const alreadyPending = await readPendingCheckOnLiveDraft(tx, competitionId, null);
    if (alreadyPending) return { hostCheck: alreadyPending, consentCarried: false };

    const opened = await insertOpenHostCheck(tx, actorUserId, competitionId, contact);
    if (opened) {
      // After the insert: a staff decision and an account erasure take the check row before the
      // competition row, so a lock taken before the insert would close a cycle with them.
      await lockCompetitionRow(tx, competitionId);
      const kept = await keepOnlyOneCheckOnDraft(tx, competitionId, opened);
      if (kept.id !== opened.id) return { hostCheck: kept, consentCarried: false };

      const consentCarried = await storeFeeConsentWithCheck(tx, press, opened.id, options);
      return { hostCheck: kept, consentCarried };
    }

    // The insert met the one open row this account may hold, read after the conflict.
    const existing = await readOpenHostCheck(tx, actorUserId);
    if (!existing) {
      throw new CompetitionError(
        "competition_invalid_transition",
        422,
        "The open host check changed during this press. Reload and retry",
      );
    }
    if (existing.competitionId !== competitionId) {
      return refuseOpenCheckOnOtherDraft(tx, actorUserId, existing.competitionId);
    }
    return {
      hostCheck: { id: existing.id, status: "pending_review", submittedAt: existing.submittedAt },
      consentCarried: false,
    };
  });

const isTrustRefusal = (error: unknown): boolean =>
  error instanceof CompetitionError && error.code === "competition_recruiter_not_trusted";

// The publish press. The access check runs first, so no automatic trust is written for a caller
// who may not publish this competition. Automatic trust runs in its own transaction and takes the
// rows in the order the Email organisasi confirm takes them: host_organization_emails, then users.
// Only the trust refusal opens a host check. Every other refusal reaches the caller unchanged.
export const publishOrOpenHostCheck = async (
  actorUserId: string,
  competitionId: string,
  db: Database = getDb(),
  options: PaidPublishOptions = {},
): Promise<PublishPressResult> => {
  const { competition: accessedCompetition, membershipRole } = await assertCompetitionAccess(
    actorUserId,
    competitionId,
    "member",
    db,
  );
  assertCompetitionIsHosted(accessedCompetition, competitionNotHostedError);
  await db.transaction((tx) => trustHostInTransaction(tx, actorUserId));

  try {
    const { competition } = await transitionCompetitionStatus(
      actorUserId,
      competitionId,
      "published",
      db,
      options,
    );
    return { outcome: "published", competition };
  } catch (error) {
    if (!isTrustRefusal(error)) throw error;
  }

  const press: HostCheckPress = {
    actorUserId,
    actorRole: membershipRole,
    institutionId: accessedCompetition.institutionId,
    competitionId,
  };
  const { hostCheck, consentCarried } = await openHostCheck(press, db, options);
  return { outcome: "host_check_opened", hostCheck, consentCarried };
};

// The audit row of a withdraw takes FOR KEY SHARE on the actor's users row through its foreign key,
// and a staff decision takes the host's users row FOR UPDATE before it takes the check row. A withdraw
// by the host that already held the check row would wait on staff while staff wait on it. Taking the
// share first moves that wait ahead of the check row.
const lockActorUsersRowShared = async (tx: Database, actorUserId: string): Promise<void> => {
  await tx.select({ id: users.id }).from(users).where(eq(users.id, actorUserId)).for("key share");
};

// An owner or staff member of the draft's institution takes back the pending check on this draft, so
// the draft can be edited again. The draft belongs to the workspace and the lock stops all of them,
// so the compare-and-set matches the pending check of this competition whoever opened it. The check
// closes as rejected with no guideline item, so it never reads as a staff turn-down, and the one open
// check its opener may hold is free for the next press. The audit row names both accounts.
export const withdrawHostCheck = async (
  actorUserId: string,
  competitionId: string,
  db: Database = getDb(),
): Promise<void> => {
  const { competition } = await assertCompetitionAccess(actorUserId, competitionId, "member", db);

  await db.transaction(async (tx) => {
    await lockActorUsersRowShared(tx, actorUserId);
    const [withdrawn] = await tx
      .update(recruiterVerificationSubmissions)
      .set({
        status: "rejected",
        rejectionReason: WITHDRAWN_BY_HOST_CLOSE_REASON,
        resubmissionAllowed: false,
        reviewedAt: sql`now()`,
      })
      .where(
        and(
          eq(recruiterVerificationSubmissions.competitionId, competition.id),
          eq(recruiterVerificationSubmissions.status, "pending_review"),
        ),
      )
      .returning({
        id: recruiterVerificationSubmissions.id,
        openedByUserId: recruiterVerificationSubmissions.userId,
      });
    if (!withdrawn) {
      throw new CompetitionError(
        "host_check_not_pending",
        409,
        "Permintaan pemeriksaan ini sudah tidak menunggu keputusan.",
      );
    }

    await tx.insert(institutionAuditLogs).values({
      institutionId: competition.institutionId,
      actorUserId,
      action: "host_check.withdrawn",
      metadata: {
        competitionId: competition.id,
        hostCheckId: withdrawn.id,
        openedByUserId: withdrawn.openedByUserId,
      },
    });
  });
};

const readOpenHostCheckOnLiveDraft = async (
  db: Database,
  userId: string,
): Promise<{ competitionId: string } | null> => {
  const [open] = await db
    .select({ competitionId: competitions.id })
    .from(recruiterVerificationSubmissions)
    .innerJoin(
      competitions,
      and(eq(competitions.id, recruiterVerificationSubmissions.competitionId), isLiveDraft),
    )
    .where(
      and(
        eq(recruiterVerificationSubmissions.userId, userId),
        inArray(recruiterVerificationSubmissions.status, [...OPEN_STATUSES]),
      ),
    )
    .limit(1);
  return open ?? null;
};

// Only a staff decision counts: it names its draft, and a staff turn-down always names a guideline
// item. A request closed without a draft, or a check closed because its draft went away, names no
// guideline item and never reads as a turn-down.
const readNewestStaffDecision = async (db: Database, userId: string) => {
  const [decision] = await db
    .select({
      status: recruiterVerificationSubmissions.status,
      guidelineItem: recruiterVerificationSubmissions.guidelineItem,
      note: recruiterVerificationSubmissions.rejectionReason,
    })
    .from(recruiterVerificationSubmissions)
    .where(
      and(
        eq(recruiterVerificationSubmissions.userId, userId),
        isNotNull(recruiterVerificationSubmissions.competitionId),
        isNotNull(recruiterVerificationSubmissions.reviewedAt),
        or(
          eq(recruiterVerificationSubmissions.status, "approved"),
          and(
            eq(recruiterVerificationSubmissions.status, "rejected"),
            isNotNull(recruiterVerificationSubmissions.guidelineItem),
          ),
        ),
      ),
    )
    .orderBy(
      desc(recruiterVerificationSubmissions.reviewedAt),
      desc(recruiterVerificationSubmissions.id),
    )
    .limit(1);
  return decision ?? null;
};

// The check that locks this draft, whoever opened it. It is read for an actor who runs the draft's
// institution as owner or staff, because the lock stops all of them and any of them may withdraw.
const readsPendingCheckOnThisDraft = async (
  db: Database,
  actorUserId: string,
  competitionId: string,
): Promise<boolean> => {
  const [pending] = await db
    .select({ id: recruiterVerificationSubmissions.id })
    .from(recruiterVerificationSubmissions)
    .innerJoin(competitions, eq(competitions.id, recruiterVerificationSubmissions.competitionId))
    .innerJoin(institutionMemberships, runsInstitutionOfCompetition(actorUserId))
    .where(
      and(
        eq(recruiterVerificationSubmissions.competitionId, competitionId),
        eq(recruiterVerificationSubmissions.status, "pending_review"),
        isLiveDraft,
      ),
    )
    .limit(1);
  return pending !== undefined;
};

// A pending check on this draft is read before the trust shortcuts, because the server refuses every
// write to the draft while it waits, whoever opened it and whatever the reader's trust is now.
export const readHostCheckStateForActor = async (
  actorUserId: string,
  competition: Pick<CompetitionRow, "id" | "institutionId">,
  db: Database = getDb(),
): Promise<HostCheckReadout> => {
  if (await readsPendingCheckOnThisDraft(db, actorUserId, competition.id)) {
    return { state: "pending" };
  }
  if (await isPublishTrustSatisfied(actorUserId, competition.institutionId, db)) {
    return { state: "not_needed" };
  }
  if (await wouldTrustHostAutomatically(db, actorUserId)) return { state: "not_needed" };

  const open = await readOpenHostCheckOnLiveDraft(db, actorUserId);
  if (open?.competitionId === competition.id) return { state: "pending" };
  if (open) {
    const title = await readTitleOfDraftTheActorRuns(db, actorUserId, open.competitionId);
    if (title === null) return { state: "pending_other_draft" };
    return { state: "pending_other_draft", competitionTitle: title };
  }

  const decision = await readNewestStaffDecision(db, actorUserId);
  if (decision === null || decision.status !== "rejected" || decision.guidelineItem === null) {
    if (await isHostTrustRemoved(actorUserId, db)) return { state: "needed", trustRemoved: true };
    return { state: "needed" };
  }
  return {
    state: "turned_down",
    guidelineItem: decision.guidelineItem,
    note: decision.note ?? undefined,
  };
};

// Asks the publish predicate for every workspace the account runs as an active owner or staff member,
// so the card says what a press there would do. A suspended workspace refuses every press, and the
// workspace of a deleted account is suspended with it, so neither counts.
const runsWorkspaceWithTrustedOwner = async (db: Database, userId: string): Promise<boolean> => {
  const runs = await db
    .select({ institutionId: institutionMemberships.institutionId })
    .from(institutionMemberships)
    .innerJoin(institutions, eq(institutions.id, institutionMemberships.institutionId))
    .where(
      and(
        eq(institutionMemberships.userId, userId),
        eq(institutionMemberships.status, "active"),
        inArray(institutionMemberships.membershipRole, MEMBER_ROLES),
        isNull(institutions.suspendedAt),
      ),
    );
  for (const { institutionId } of runs) {
    if (await isPublishTrustSatisfied(userId, institutionId, db)) return true;
  }
  return false;
};

// A recorded address on a domain that never makes a trusted host does not count, so the card still
// offers the field to confirm another one.
const holdsConfirmedOrganizationEmail = async (db: Database, userId: string): Promise<boolean> => {
  const [organizationEmail] = await db
    .select({ domain: hostOrganizationEmails.domain })
    .from(hostOrganizationEmails)
    .where(eq(hostOrganizationEmails.userId, userId))
    .limit(1);
  if (!organizationEmail) return false;
  return !isNeverOrganizationEmailDomain(organizationEmail.domain);
};

// An open check outranks a standing removal, because the host waits on that check either way. The
// title of the waiting draft follows the rule of readTitleOfDraftTheActorRuns.
export const readHostStatusForAccount = async (
  userId: string,
  db: Database = getDb(),
): Promise<HostStatus> => {
  const [account] = await db
    .select({
      tier: users.recruiterVerificationTier,
      trustRemovedAt: users.hostTrustRemovedAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (account?.tier === "elevated") return { state: "trusted" };

  const open = await readOpenHostCheckOnLiveDraft(db, userId);
  if (open) {
    const title = await readTitleOfDraftTheActorRuns(db, userId, open.competitionId);
    return title === null ? { state: "pending" } : { state: "pending", competitionTitle: title };
  }

  if (account !== undefined && account.trustRemovedAt !== null) return { state: "trust_removed" };
  const status: HostStatus = { state: "not_trusted" };
  const runsTrustedWorkspace = await runsWorkspaceWithTrustedOwner(db, userId);
  if (runsTrustedWorkspace) status.runsTrustedWorkspace = true;
  const organizationEmailConfirmed = await holdsConfirmedOrganizationEmail(db, userId);
  if (organizationEmailConfirmed) status.organizationEmailConfirmed = true;
  return status;
};
