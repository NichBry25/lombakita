import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-claim-approval");

import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { isCompetitionAddressTaken } from "@/server/competitions/competition-address";
import {
  buildSlugCandidate,
  deriveSlugBaseFromTitle,
  MAX_SLUG_ATTEMPTS,
} from "@/server/competitions/competition-service";
import { ORGANIZER_TAKEDOWN_REASON } from "@/lib/reposts/repost-takedown-reasons";
import type { Database } from "@/server/db/client";
import {
  competitionAddressRedirects,
  competitions,
  institutionAuditLogs,
  institutionMemberships,
  institutions,
  repostClaims,
  competitionContacts,
  users,
} from "@/server/db/schema";
import { invalidRepostValue, RepostError } from "@/server/reposts/repost-error";
import type { RepostRow } from "@/server/reposts/repost-fields";
import { hostTrustRemovedError } from "@/server/reposts/repost-manual-mutation";
import type { TransactionClient } from "@/server/reposts/repost-staff-mutation";
import { assertRepostWorkspaceNotSuspended } from "@/server/reposts/repost-store";

export type ClaimApprovalOutcome = "moved" | "taken_down" | "disputed";

export const CLAIM_AUDIT_ACTION = "repost.claimed";

type ClaimRow = typeof repostClaims.$inferSelect;
type Reader = Pick<Database, "select">;

export const targetSlugUnavailableError = (): RepostError =>
  invalidRepostValue("slug", "Alamat lomba tidak tersedia di institusi ini.");

export const repostNotFoundError = (): RepostError =>
  new RepostError("repost_not_found", 404, "Repost tidak ditemukan.");

export const claimTargetInvalidError = (): RepostError =>
  new RepostError(
    "repost_claim_target_invalid",
    409,
    "Anda tidak bisa memindahkan lomba ke institusi ini.",
  );

export const claimNotOpenError = (): RepostError =>
  new RepostError("repost_claim_not_open", 409, "Klaim ini sudah diputuskan.");

export const claimNotFoundError = (): RepostError =>
  new RepostError("repost_not_found", 404, "Klaim tidak ditemukan.");

/** The competition row, or a not-found refusal when it does not exist. */
export const readRepostRow = async (tx: Reader, competitionId: string): Promise<RepostRow> => {
  const [repost] = await tx
    .select()
    .from(competitions)
    .where(eq(competitions.id, competitionId))
    .limit(1);
  if (!repost) throw repostNotFoundError();
  return repost;
};

const readOpenClaim = async (tx: TransactionClient, claimId: string): Promise<ClaimRow> => {
  const [claim] = await tx.select().from(repostClaims).where(eq(repostClaims.id, claimId)).limit(1);
  if (!claim) throw claimNotFoundError();
  if (claim.status !== "pending" && claim.status !== "disputed") throw claimNotOpenError();
  return claim;
};

const assertClaimantStillTrusted = async (tx: TransactionClient, userId: string): Promise<void> => {
  const [account] = await tx
    .select({ hostTrustRemovedAt: users.hostTrustRemovedAt })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (account !== undefined && account.hostTrustRemovedAt !== null) throw hostTrustRemovedError();
};

type TakedownColumns = Pick<
  RepostRow,
  "takenDownAt" | "takenDownKind" | "takenDownByUserId" | "claimedAt" | "claimedByUserId"
>;

/**
 * True when a take_down claim wrote the takedown the row carries. The claim stamps the takedown and
 * the claim columns with the same time and the claimant, which no staff or poster takedown does.
 */
export const isTakenDownByClaim = (repost: TakedownColumns): boolean => {
  const { takenDownAt, claimedAt, takenDownByUserId, claimedByUserId } = repost;
  if (takenDownAt === null || claimedAt === null) return false;
  if (repost.takenDownKind !== "organizer_request") return false;
  if (takenDownByUserId === null || takenDownByUserId !== claimedByUserId) return false;
  return takenDownAt.getTime() === claimedAt.getTime();
};

const CLAIM_TAKEDOWN_UNDO_DAYS = 30;
export const CLAIM_TAKEDOWN_UNDO_WINDOW_MS = CLAIM_TAKEDOWN_UNDO_DAYS * 24 * 60 * 60 * 1000;

/** True while a takedown by a take_down claim can still be undone. From then on it is final. */
export const canStillUndoClaimTakedown = (repost: TakedownColumns, now: Date): boolean => {
  if (repost.takenDownAt === null || !isTakenDownByClaim(repost)) return false;
  return now.getTime() - repost.takenDownAt.getTime() < CLAIM_TAKEDOWN_UNDO_WINDOW_MS;
};

/**
 * What an approval checks about the repost besides the claim. `currentWorkspaceMayBeSuspended` is for
 * an overturn that moves the repost out of the workspace of the claimant who lost: that workspace
 * being suspended is no reason to keep the repost there, and the target is checked on its own.
 */
export type ApprovalChecks = { currentWorkspaceMayBeSuspended?: boolean };

/**
 * Refuses a repost that is deleted, in a suspended workspace, or taken down other than by a take_down
 * claim that can still be undone. A repost such a claim took down still takes claims, and they are
 * stored as disputed.
 */
export const assertRepostStillOpenToClaims = async (
  tx: Reader,
  repost: Pick<RepostRow, "deletedAt" | "institutionId"> & TakedownColumns,
  now: Date,
  checks: ApprovalChecks = {},
): Promise<void> => {
  if (repost.deletedAt !== null) throw repostNotFoundError();
  if (checks.currentWorkspaceMayBeSuspended !== true) {
    await assertRepostWorkspaceNotSuspended(tx, repost);
  }
  if (repost.takenDownAt === null) return;
  if (!canStillUndoClaimTakedown(repost, now)) throw repostNotFoundError();
};

/** The id of the workspace when the claimant runs it and it may take a moved repost, else a refusal. */
export const requireUsableClaimTarget = async (
  tx: Reader,
  claimantUserId: string,
  targetInstitutionId: string | null,
): Promise<string> => {
  if (targetInstitutionId === null) throw claimTargetInvalidError();
  const [row] = await tx
    .select({ id: institutions.id })
    .from(institutions)
    .innerJoin(institutionMemberships, eq(institutionMemberships.institutionId, institutions.id))
    .where(
      and(
        eq(institutions.id, targetInstitutionId),
        eq(institutions.isHouseWorkspace, false),
        isNull(institutions.suspendedAt),
        eq(institutionMemberships.userId, claimantUserId),
        eq(institutionMemberships.status, "active"),
        inArray(institutionMemberships.membershipRole, ["institution_owner", "institution_staff"]),
      ),
    )
    .limit(1);
  if (!row) throw claimTargetInvalidError();
  return row.id;
};

/** True when a claim of the competition was approved, or the competition already carries a claim. */
export const anApprovedClaimExists = async (
  tx: Reader,
  repost: Pick<RepostRow, "id" | "claimedAt">,
): Promise<boolean> => {
  if (repost.claimedAt !== null) return true;
  const [approved] = await tx
    .select({ id: repostClaims.id })
    .from(repostClaims)
    .where(and(eq(repostClaims.competitionId, repost.id), eq(repostClaims.status, "approved")))
    .limit(1);
  return approved !== undefined;
};

const OPEN_CLAIM_STATUSES: ClaimRow["status"][] = ["pending", "disputed"];

// The compare-and-set on status makes a claim that was decided meanwhile, by a refusal of the account
// deletion for one, refuse here and roll the whole decision back.
export const markClaimDisputed = async (tx: TransactionClient, claimId: string): Promise<void> => {
  const [disputed] = await tx
    .update(repostClaims)
    .set({ status: "disputed" })
    .where(and(eq(repostClaims.id, claimId), inArray(repostClaims.status, OPEN_CLAIM_STATUSES)))
    .returning({ id: repostClaims.id });
  if (!disputed) throw claimNotOpenError();
};

const markClaimApproved = async (
  tx: TransactionClient,
  claimId: string,
  decidedByUserId: string | null,
  now: Date,
): Promise<void> => {
  const [approved] = await tx
    .update(repostClaims)
    .set({ status: "approved", decidedAt: now, decidedByUserId })
    .where(and(eq(repostClaims.id, claimId), inArray(repostClaims.status, OPEN_CLAIM_STATUSES)))
    .returning({ id: repostClaims.id });
  if (!approved) throw claimNotOpenError();
};

const disputeOtherPendingClaims = async (
  tx: TransactionClient,
  competitionId: string,
  approvedClaimId: string,
): Promise<void> => {
  await tx
    .update(repostClaims)
    .set({ status: "disputed" })
    .where(
      and(
        eq(repostClaims.competitionId, competitionId),
        eq(repostClaims.status, "pending"),
        ne(repostClaims.id, approvedClaimId),
      ),
    );
};

// The current slug stays unless the target already holds the address, by another competition of any
// status or by an old address that redirects elsewhere. The repost's own old addresses do not count.
const pickSlugInTarget = async (
  tx: TransactionClient,
  repost: RepostRow,
  targetInstitutionId: string,
): Promise<string> => {
  const isTaken = (slug: string): Promise<boolean> =>
    isCompetitionAddressTaken(tx, targetInstitutionId, slug, repost.id);
  if (!(await isTaken(repost.slug))) return repost.slug;

  const baseSlug = deriveSlugBaseFromTitle(repost.title);
  for (let attempt = 0; attempt < MAX_SLUG_ATTEMPTS; attempt += 1) {
    const candidate = buildSlugCandidate(baseSlug, attempt);
    if (!(await isTaken(candidate))) return candidate;
  }
  throw targetSlugUnavailableError();
};

const recordOldAddressRedirect = async (
  tx: TransactionClient,
  repost: RepostRow,
): Promise<void> => {
  const [oldWorkspace] = await tx
    .select({ slug: institutions.slug })
    .from(institutions)
    .where(eq(institutions.id, repost.institutionId))
    .limit(1);
  if (!oldWorkspace) throw new Error("The workspace of the repost does not exist");

  await tx
    .insert(competitionAddressRedirects)
    .values({
      oldInstitutionSlug: oldWorkspace.slug,
      oldCompetitionSlug: repost.slug,
      competitionId: repost.id,
    })
    .onConflictDoUpdate({
      target: [
        competitionAddressRedirects.oldInstitutionSlug,
        competitionAddressRedirects.oldCompetitionSlug,
      ],
      set: { competitionId: repost.id },
    });
};

type ClaimColumns = { claimedAt: Date | null; claimedByUserId: string | null };

// A repost that stays in its workspace keeps its address and writes no redirect to itself.
const relocateRepost = async (
  tx: TransactionClient,
  repost: RepostRow,
  targetInstitutionId: string,
  claimColumns: ClaimColumns,
  now: Date,
): Promise<void> => {
  if (repost.institutionId === targetInstitutionId) {
    await tx
      .update(competitions)
      .set({ ...claimColumns, updatedAt: now })
      .where(eq(competitions.id, repost.id));
    return;
  }
  const slug = await pickSlugInTarget(tx, repost, targetInstitutionId);
  await recordOldAddressRedirect(tx, repost);
  await tx
    .update(competitions)
    .set({ institutionId: targetInstitutionId, slug, ...claimColumns, updatedAt: now })
    .where(eq(competitions.id, repost.id));
};

const writeClaimAuditRow = async (
  tx: TransactionClient,
  institutionId: string,
  repostId: string,
  claim: ClaimRow,
): Promise<void> => {
  await tx.insert(institutionAuditLogs).values({
    institutionId,
    actorUserId: claim.claimantUserId,
    action: CLAIM_AUDIT_ACTION,
    metadata: { competitionId: repostId, claimId: claim.id },
  });
};

const moveRepostToTarget = async (
  tx: TransactionClient,
  repost: RepostRow,
  claim: ClaimRow,
  targetInstitutionId: string,
  now: Date,
): Promise<void> => {
  const claimColumns = { claimedAt: now, claimedByUserId: claim.claimantUserId };
  await relocateRepost(tx, repost, targetInstitutionId, claimColumns, now);
  await writeClaimAuditRow(tx, targetInstitutionId, repost.id, claim);
};

/**
 * Puts a moved repost back into the house workspace with a free address there and a redirect from the
 * address it had, and clears the claim columns the move set.
 */
export const moveRepostBackToHouseWorkspace = async (
  tx: TransactionClient,
  repost: RepostRow,
  houseInstitutionId: string,
  now: Date,
): Promise<void> => {
  const noClaim = { claimedAt: null, claimedByUserId: null };
  await relocateRepost(tx, repost, houseInstitutionId, noClaim, now);
};

// The claim columns carry the claimant too, so the row alone says who took it down and why.
const takeRepostDownForOrganizer = async (
  tx: TransactionClient,
  repost: RepostRow,
  claim: ClaimRow,
  now: Date,
): Promise<void> => {
  await tx
    .update(competitions)
    .set({
      takenDownAt: now,
      takenDownKind: "organizer_request",
      takenDownReason: ORGANIZER_TAKEDOWN_REASON,
      takenDownByUserId: claim.claimantUserId,
      claimedAt: now,
      claimedByUserId: claim.claimantUserId,
      updatedAt: now,
    })
    .where(eq(competitions.id, repost.id));
  await tx.delete(competitionContacts).where(eq(competitionContacts.competitionId, repost.id));
  await writeClaimAuditRow(tx, repost.institutionId, repost.id, claim);
};

/**
 * Decides one open claim in favour of its claimant. The caller holds the lock of the competition row,
 * so no other claim of it is decided at the same time. When a claim of the competition was approved
 * already, this one is stored as disputed and nothing else changes. Otherwise it is approved, the
 * other pending claims become disputed, and the repost is moved or taken down as the claim chose.
 * `decidedByUserId` is null for an approval that needed no staff.
 */
export const approveClaimInTransaction = async (
  tx: TransactionClient,
  claimId: string,
  decidedByUserId: string | null,
  now: Date,
  checks: ApprovalChecks = {},
): Promise<ClaimApprovalOutcome> => {
  const claim = await readOpenClaim(tx, claimId);
  await assertClaimantStillTrusted(tx, claim.claimantUserId);
  const repost = await readRepostRow(tx, claim.competitionId);
  await assertRepostStillOpenToClaims(tx, repost, now, checks);
  const targetInstitutionId =
    claim.claimAction === "move"
      ? await requireUsableClaimTarget(tx, claim.claimantUserId, claim.targetInstitutionId)
      : null;

  if (await anApprovedClaimExists(tx, repost)) {
    await markClaimDisputed(tx, claim.id);
    return "disputed";
  }

  await markClaimApproved(tx, claim.id, decidedByUserId, now);
  await disputeOtherPendingClaims(tx, repost.id, claim.id);
  if (targetInstitutionId === null) {
    await takeRepostDownForOrganizer(tx, repost, claim, now);
    return "taken_down";
  }
  await moveRepostToTarget(tx, repost, claim, targetInstitutionId, now);
  return "moved";
};
