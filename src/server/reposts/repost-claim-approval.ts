import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-claim-approval");

import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { isCompetitionAddressTaken } from "@/server/competitions/competition-address";
import {
  buildSlugCandidate,
  deriveSlugBaseFromTitle,
  MAX_SLUG_ATTEMPTS,
} from "@/server/competitions/competition-service";
import type { Database } from "@/server/db/client";
import {
  competitionAddressRedirects,
  competitions,
  institutionAuditLogs,
  institutionMemberships,
  institutions,
  repostClaims,
  repostContacts,
  users,
} from "@/server/db/schema";
import { invalidRepostValue, RepostError } from "@/server/reposts/repost-error";
import type { RepostRow } from "@/server/reposts/repost-fields";
import { hostTrustRemovedError } from "@/server/reposts/repost-manual-mutation";
import type { TransactionClient } from "@/server/reposts/repost-staff-mutation";

export type ClaimApprovalOutcome = "moved" | "taken_down" | "disputed";

export const ORGANIZER_TAKEDOWN_REASON = "Diturunkan atas permintaan penyelenggara.";
export const CLAIM_AUDIT_ACTION = "repost.claimed";

type ClaimRow = typeof repostClaims.$inferSelect;
type Reader = Pick<Database, "select">;

export const targetSlugUnavailableError = (): RepostError =>
  invalidRepostValue("slug", "Alamat lomba tidak tersedia di ruang kerja ini.");

export const repostNotFoundError = (): RepostError =>
  new RepostError("repost_not_found", 404, "Repost tidak ditemukan.");

export const claimTargetInvalidError = (): RepostError =>
  new RepostError(
    "repost_claim_target_invalid",
    409,
    "Kamu tidak bisa memindahkan lomba ke ruang kerja ini.",
  );

export const claimNotOpenError = (): RepostError =>
  new RepostError("repost_claim_not_open", 409, "Klaim ini sudah diputuskan.");

export const claimNotFoundError = (): RepostError =>
  new RepostError("repost_not_found", 404, "Klaim tidak ditemukan.");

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

const hasApprovedTakeDownClaim = async (tx: Reader, competitionId: string): Promise<boolean> => {
  const [row] = await tx
    .select({ id: repostClaims.id })
    .from(repostClaims)
    .where(
      and(
        eq(repostClaims.competitionId, competitionId),
        eq(repostClaims.status, "approved"),
        eq(repostClaims.claimAction, "take_down"),
      ),
    )
    .limit(1);
  return row !== undefined;
};

/**
 * Refuses a repost that is deleted, or taken down other than through an approved take_down claim.
 * A repost an approved claim took down still takes claims, and they are stored as disputed.
 */
export const assertRepostStillOpenToClaims = async (
  tx: Reader,
  repost: Pick<RepostRow, "id" | "deletedAt" | "takenDownAt">,
): Promise<void> => {
  if (repost.deletedAt !== null) throw repostNotFoundError();
  if (repost.takenDownAt === null) return;
  if (!(await hasApprovedTakeDownClaim(tx, repost.id))) throw repostNotFoundError();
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

export const markClaimDisputed = async (tx: TransactionClient, claimId: string): Promise<void> => {
  await tx.update(repostClaims).set({ status: "disputed" }).where(eq(repostClaims.id, claimId));
};

const markClaimApproved = async (
  tx: TransactionClient,
  claimId: string,
  decidedByUserId: string | null,
  now: Date,
): Promise<void> => {
  await tx
    .update(repostClaims)
    .set({ status: "approved", decidedAt: now, decidedByUserId })
    .where(eq(repostClaims.id, claimId));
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

// The current slug stays unless the target already holds the address, by a competition of any status
// or by an old address that redirects.
const pickSlugInTarget = async (
  tx: TransactionClient,
  repost: RepostRow,
  targetInstitutionId: string,
): Promise<string> => {
  if (!(await isCompetitionAddressTaken(tx, targetInstitutionId, repost.slug))) return repost.slug;

  const baseSlug = deriveSlugBaseFromTitle(repost.title);
  for (let attempt = 0; attempt < MAX_SLUG_ATTEMPTS; attempt += 1) {
    const candidate = buildSlugCandidate(baseSlug, attempt);
    if (!(await isCompetitionAddressTaken(tx, targetInstitutionId, candidate))) return candidate;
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

const moveRepostToTarget = async (
  tx: TransactionClient,
  repost: RepostRow,
  claim: ClaimRow,
  targetInstitutionId: string,
  now: Date,
): Promise<void> => {
  const slug = await pickSlugInTarget(tx, repost, targetInstitutionId);
  await recordOldAddressRedirect(tx, repost);
  await tx
    .update(competitions)
    .set({
      institutionId: targetInstitutionId,
      slug,
      claimedAt: now,
      claimedByUserId: claim.claimantUserId,
      updatedAt: now,
    })
    .where(eq(competitions.id, repost.id));
  await tx.insert(institutionAuditLogs).values({
    institutionId: targetInstitutionId,
    actorUserId: claim.claimantUserId,
    action: CLAIM_AUDIT_ACTION,
    metadata: { competitionId: repost.id, claimId: claim.id },
  });
};

const takeRepostDownForOrganizer = async (
  tx: TransactionClient,
  repostId: string,
  claimantUserId: string,
  now: Date,
): Promise<void> => {
  await tx
    .update(competitions)
    .set({
      takenDownAt: now,
      takenDownKind: "organizer_request",
      takenDownReason: ORGANIZER_TAKEDOWN_REASON,
      takenDownByUserId: claimantUserId,
      updatedAt: now,
    })
    .where(eq(competitions.id, repostId));
  await tx.delete(repostContacts).where(eq(repostContacts.competitionId, repostId));
};

const readCompetitionOfClaim = async (
  tx: TransactionClient,
  competitionId: string,
): Promise<RepostRow> => {
  const [repost] = await tx
    .select()
    .from(competitions)
    .where(eq(competitions.id, competitionId))
    .limit(1);
  if (!repost) throw repostNotFoundError();
  return repost;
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
): Promise<ClaimApprovalOutcome> => {
  const claim = await readOpenClaim(tx, claimId);
  await assertClaimantStillTrusted(tx, claim.claimantUserId);
  const repost = await readCompetitionOfClaim(tx, claim.competitionId);
  await assertRepostStillOpenToClaims(tx, repost);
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
    await takeRepostDownForOrganizer(tx, repost.id, claim.claimantUserId, now);
    return "taken_down";
  }
  await moveRepostToTarget(tx, repost, claim, targetInstitutionId, now);
  return "moved";
};
