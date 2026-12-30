import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-claim-staff-service");

import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { MAX_SLUG_ATTEMPTS } from "@/server/competitions/competition-service";
import { getDb, type Database } from "@/server/db/client";
import {
  competitions,
  institutionAuditLogs,
  institutions,
  repostClaims,
  competitionContacts,
  users,
} from "@/server/db/schema";
import {
  assertOperatorHasNoInstitutionRelationship,
  OPERATOR_ACTOR_CONFLICTED_ACTION_MESSAGE,
} from "@/server/institution-verification/operator-institution-conflict";
import { normalizedWebsiteHostOf } from "@/server/institution-verification/tick-domain";
import { resolvePlatformOpsActor } from "@/server/platform-ops/operator-actor";
import {
  approveClaimInTransaction,
  claimNotFoundError,
  claimNotOpenError,
  moveRepostBackToHouseWorkspace,
  readRepostRow,
  targetSlugUnavailableError,
  type ApprovalChecks,
  type ClaimApprovalOutcome,
} from "@/server/reposts/repost-claim-approval";
import { isWebsiteHostTyped, organizationEmailMatch } from "@/server/reposts/repost-claim-proof";
import { canStillUndoClaimTakedown } from "@/server/reposts/repost-claim-undo";
import { CLAIM_DOCUMENT_RULES } from "@/server/reposts/repost-claim-service";
import { SOURCE_FIELDS_LOCKED_BY_CLAIM } from "@/lib/reposts/repost-source-fields";
import { MANUAL_REPOST_AUDIT_ACTIONS } from "@/server/reposts/repost-manual-mutation";
import { isBody, type Body } from "@/server/reposts/repost-body-readers";
import {
  assertNoStageCorrections,
  parseCabangCorrections,
  parseGuidebookCorrections,
  storeCabangCorrections,
  type CabangCorrections,
  type GuidebookCorrection,
} from "@/server/reposts/repost-cabang-corrections";
import { loadRepostCategories, removeReaderNotes } from "@/server/reposts/repost-category-store";
import { invalidRepostValue, RepostError } from "@/server/reposts/repost-error";
import type { RepostRow } from "@/server/reposts/repost-fields";
import {
  deleteGuidebookObjectsAfterCommit,
  type StoredGuidebookObject,
} from "@/server/reposts/repost-guidebook-store";
import {
  deleteObjectAfterCommit,
  storageUnavailableError,
} from "@/server/competitions/competition-image-service";
import {
  assertOperatorDidNotPostRepost,
  clearGeneralValuesOfRow,
  isRestorable,
  loadRepostContent,
  operatorIsPosterError,
  readImageIds,
  readOptionalNote,
  readRequiredNote,
  removeImagesAndCloseGap,
  type ModerationContext,
  type TakedownQueueRepostContent,
} from "@/server/reposts/repost-moderation-service";
import {
  enqueueClaimApprovalNotices,
  enqueueClaimOverturnNotices,
  enqueueClaimRefusedNotice,
  posterOf,
  type ClaimApprovalNoticeFacts,
} from "@/server/reposts/repost-notice-enqueue";
import {
  withDatabaseRefusalsMapped,
  writeAuditRow,
  type TransactionClient,
} from "@/server/reposts/repost-staff-mutation";
import { assertStoredRepostLinksFree } from "@/server/reposts/repost-link-guard";
import { isSharedHost } from "@/server/reposts/repost-shared-hosts";
import { loadHouseWorkspaceId, loadRepostForUpdate } from "@/server/reposts/repost-store";
import {
  isSlugCollision,
  searchSyncOf,
  type SearchSync,
} from "@/server/reposts/repost-write-steps";
import { generatePresignedGetUrl, isR2Available } from "@/server/storage/r2.client";
import { QUEUE_PAGE_SIZE, sliceToQueuePage } from "@/lib/pagination/queue-page";

export const CLAIM_STAFF_AUDIT_EVENTS = {
  approved: "platform_ops_repost_claim_approved",
  refused: "platform_ops_repost_claim_refused",
  disputeKept: "platform_ops_repost_claim_dispute_kept",
  overturned: "platform_ops_repost_claim_overturned",
  documentOpened: "platform_ops_repost_claim_document_opened",
} as const;

const DOCUMENT_URL_EXPIRY_SECONDS = 60;

const MANUAL_REPOST_MARK = "Sumber dan situs ditulis pengunggah";

const STAFF_CHECK_LINES = {
  instagramBio:
    "Pastikan sendiri lewat pencarian bahwa akun sumber milik penyelenggara, lalu buka bio akun itu.",
  contactThroughOwnChannel:
    "Hubungi penyelenggara hanya lewat kanal yang Anda temukan sendiri, bukan yang disebut di listing atau di dokumen klaim.",
  websiteFromReader:
    "Situs penyelenggara diisi pembaca Instagram dari postingan. Pastikan situs itu milik penyelenggara sebelum menyetujui.",
  websiteNotTyped:
    "Situs penyelenggara belum tercatat diketik orang, bisa saja diisi Isian AI. Pastikan situs itu milik penyelenggara sebelum menyetujui.",
  websiteOnSharedHost:
    "Situs penyelenggara ada di layanan yang dipakai banyak pihak. Email yang cocok belum membuktikan pemiliknya.",
} as const;

type ClaimRow = typeof repostClaims.$inferSelect;
type ClaimMethod = ClaimRow["method"];
type RepostChannel = RepostRow["channel"];
type SearchSyncAction = "upsert" | "remove";
type OpenClaimStatus = "pending" | "disputed";

export type ClaimDecisionOutcome = ClaimApprovalOutcome | "refused" | "overturned";

export type FinishedDecision = { outcome: ClaimDecisionOutcome; searchSync: SearchSync | null };

export type OverturnCorrections = {
  categories: CabangCorrections;
  guidebooks: GuidebookCorrection[];
  removeImageIds: string[];
};

export type ClaimStaffDecision =
  | { action: "approve"; note: string | null }
  | { action: "refuse"; note: string | null }
  | { action: "keep"; note: string | null }
  | { action: "overturn"; note: string; corrections: OverturnCorrections };

export type ClaimQueueOverturnContent = TakedownQueueRepostContent;

export type ClaimQueueItem = {
  id: string;
  status: OpenClaimStatus;
  method: ClaimMethod;
  claimAction: ClaimRow["claimAction"];
  proofValue: string | null;
  // True while the email domain of an organization_email claim still matches the website of the
  // repost, and false for every other claim.
  emailDomainMatchesWebsite: boolean;
  createdAt: Date;
  documentCount: number;
  claimantName: string | null;
  claimantEmail: string;
  // Null for a take_down claim, and when the workspace no longer exists.
  target: { displayName: string; publicPath: string } | null;
  competition: {
    id: string;
    title: string;
    publicPath: string;
    channel: RepostChannel;
    sourcePlatform: RepostRow["sourcePlatform"];
    sourceAccount: string | null;
    originalPostUrl: string | null;
    organizerWebsiteUrl: string | null;
  };
  // Set on every claim of a manual repost: its source and website were typed by the poster.
  manualRepostMark: string | null;
  // When one of the source facts of the repost last changed after its first publish, or null.
  sourceChangedAfterPublishAt: Date | null;
  // What staff confirm for this method. Null for organization_email whose domain matches the website
  // of a manual repost, or of a staff repost the reader did not make whose website a person typed and
  // is on no shared host. Such a claim shows the matched domain.
  staffCheck: string | null;
  // Only for a disputed claim: the claim that was approved first.
  approvedClaim: {
    id: string;
    claimantName: string | null;
    claimAction: ClaimRow["claimAction"];
  } | null;
  // Only for a disputed claim: what staff may correct in the same action as an overturn.
  overturnContent: ClaimQueueOverturnContent | null;
};

type ClaimContext = ModerationContext & { claim: ClaimRow };

type DecisionResult = {
  outcome: ClaimDecisionOutcome;
  searchSync: SearchSyncAction | null;
  removedImageKeys: string[];
  removedGuidebookFiles: StoredGuidebookObject[];
  // Built inside the transaction from what it read, and run after the commit.
  tellAfterCommit: () => Promise<void>;
};

// ── Reading a decision ───────────────────────────────────────────────────────────────────────

const NO_CORRECTIONS: OverturnCorrections = {
  categories: {},
  guidebooks: [],
  removeImageIds: [],
};

const parseOverturnCorrections = (input: unknown): OverturnCorrections => {
  if (input === undefined || input === null) return NO_CORRECTIONS;
  if (!isBody(input)) throw invalidRepostValue("corrections", "Koreksi tidak valid.");
  assertNoStageCorrections(input);
  return {
    categories: parseCabangCorrections(input),
    guidebooks: parseGuidebookCorrections(input),
    removeImageIds: readImageIds(input),
  };
};

const parseClaimStaffDecision = (input: unknown): ClaimStaffDecision => {
  if (!isBody(input)) throw invalidRepostValue("body", "Isi permintaan tidak valid.");
  const body: Body = input;
  if (body.action === "approve") return { action: "approve", note: readOptionalNote(body) };
  if (body.action === "refuse") return { action: "refuse", note: readOptionalNote(body) };
  if (body.action === "keep") return { action: "keep", note: readOptionalNote(body) };
  if (body.action === "overturn") {
    return {
      action: "overturn",
      note: readRequiredNote(body),
      corrections: parseOverturnCorrections(body.corrections),
    };
  }
  throw invalidRepostValue("action", "Pilih keputusan untuk klaim ini.");
};

const claimNotDisputedError = (): RepostError =>
  new RepostError("repost_claim_not_disputed", 409, "Klaim ini tidak sedang disengketakan.");

const documentNotFoundError = (): RepostError =>
  new RepostError("repost_claim_document_not_found", 404, "Dokumen tidak ditemukan.");

/** The index in the address of a document, or a not-found refusal before any database call. */
export const readClaimDocumentIndex = (text: string): number => {
  if (!/^\d+$/.test(text)) throw documentNotFoundError();
  const index = Number(text);
  if (index >= CLAIM_DOCUMENT_RULES.maxDocuments) throw documentNotFoundError();
  return index;
};

// ── The transaction every decision runs in ───────────────────────────────────────────────────

const findCompetitionIdOfClaim = async (
  db: Pick<Database, "select">,
  claimId: string,
): Promise<string> => {
  const [claim] = await db
    .select({ competitionId: repostClaims.competitionId })
    .from(repostClaims)
    .where(eq(repostClaims.id, claimId))
    .limit(1);
  if (!claim) throw claimNotFoundError();
  return claim.competitionId;
};

const readClaimOfCompetition = async (
  tx: TransactionClient,
  claimId: string,
  competitionId: string,
): Promise<ClaimRow> => {
  const [claim] = await tx
    .select()
    .from(repostClaims)
    .where(and(eq(repostClaims.id, claimId), eq(repostClaims.competitionId, competitionId)))
    .limit(1);
  if (!claim) throw claimNotFoundError();
  return claim;
};

// Refuses an operator tied to the workspace the repost is in, to the target of any claim the action
// reads, to any of those claims as its claimant, or to the repost as the poster of a manual repost.
const assertOperatorIsNotTiedToClaims = async (
  { tx, actor, repost }: ModerationContext,
  claims: readonly ClaimRow[],
): Promise<void> => {
  const workspaceIds = new Set<string>([repost.institutionId]);
  for (const claim of claims) {
    if (claim.targetInstitutionId !== null) workspaceIds.add(claim.targetInstitutionId);
  }
  for (const workspaceId of workspaceIds) {
    await assertOperatorHasNoInstitutionRelationship(
      tx,
      actor,
      workspaceId,
      OPERATOR_ACTOR_CONFLICTED_ACTION_MESSAGE,
    );
  }
  if (claims.some((claim) => claim.claimantUserId === actor.userId)) throw operatorIsPosterError();
  assertOperatorDidNotPostRepost(actor, repost);
};

const finishAfterCommit = async (
  competitionId: string,
  result: DecisionResult,
): Promise<FinishedDecision> => {
  await Promise.all(
    result.removedImageKeys.map((r2Key) => deleteObjectAfterCommit(competitionId, r2Key)),
  );
  await deleteGuidebookObjectsAfterCommit(result.removedGuidebookFiles);
  await result.tellAfterCommit();
  return { outcome: result.outcome, searchSync: searchSyncOf(competitionId, result.searchSync) };
};

// A move whose slug was taken by a competition that committed after the pick is read by the next
// attempt, so the whole transaction runs again.
const runClaimDecision = async (
  actorUserId: string,
  claimId: string,
  db: Database,
  decide: (context: ClaimContext) => Promise<DecisionResult>,
): Promise<FinishedDecision> => {
  const competitionId = await findCompetitionIdOfClaim(db, claimId);
  for (let attempt = 0; attempt < MAX_SLUG_ATTEMPTS; attempt += 1) {
    try {
      const result = await withDatabaseRefusalsMapped(() =>
        db.transaction(async (tx) => {
          const actor = await resolvePlatformOpsActor(tx, actorUserId);
          const repost = await loadRepostForUpdate(tx, competitionId);
          const claim = await readClaimOfCompetition(tx, claimId, competitionId);
          return decide({ tx, actor, repost, claim });
        }),
      );
      return await finishAfterCommit(competitionId, result);
    } catch (error) {
      if (isSlugCollision(error)) continue;
      throw error;
    }
  }
  throw targetSlugUnavailableError();
};

type ClaimAuditDetail = { note: string | null; metadata: Record<string, unknown> };

// The audit row names the workspace the repost is in after the change.
const writeClaimAuditRow = async (
  { tx, actor, repost }: ModerationContext,
  eventType: string,
  detail: ClaimAuditDetail,
): Promise<void> => {
  const repostAfterChange = await readRepostRow(tx, repost.id);
  await writeAuditRow({ tx, actor, repost: repostAfterChange }, eventType, {
    reason: detail.note ?? undefined,
    metadata: detail.metadata,
  });
};

const searchSyncAfterApproval = (outcome: ClaimApprovalOutcome): SearchSyncAction | null => {
  if (outcome === "moved") return "upsert";
  if (outcome === "taken_down") return "remove";
  return null;
};

// The compare-and-set on status is what makes a second decision of one claim refuse.
const setClaimDecision = async (
  { tx, actor }: ModerationContext,
  claimId: string,
  from: readonly ClaimRow["status"][],
  to: "refused" | "overturned",
  now: Date,
): Promise<void> => {
  const [decided] = await tx
    .update(repostClaims)
    .set({ status: to, decidedAt: now, decidedByUserId: actor.userId })
    .where(and(eq(repostClaims.id, claimId), inArray(repostClaims.status, [...from])))
    .returning({ id: repostClaims.id });
  if (!decided) throw claimNotOpenError();
};

// ── Approve and refuse ───────────────────────────────────────────────────────────────────────

// The repost does not change, and the claimant of the refused claim is told with the staff note.
const refusedResult = ({ claim, repost }: ClaimContext, note: string | null): DecisionResult => ({
  outcome: "refused",
  searchSync: null,
  removedImageKeys: [],
  removedGuidebookFiles: [],
  tellAfterCommit: () =>
    enqueueClaimRefusedNotice({
      competitionId: repost.id,
      claimantUserId: claim.claimantUserId,
      note,
    }),
});

/**
 * Approves a waiting claim under the checks an approval at once runs. When another claim of the
 * competition was approved already, this one is stored as disputed and nothing moves.
 */
export const approveClaimAsStaff = (
  actorUserId: string,
  claimId: string,
  note: string | null,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<FinishedDecision> =>
  runClaimDecision(actorUserId, claimId, db, async (context) => {
    await assertOperatorIsNotTiedToClaims(context, [context.claim]);
    const outcome = await approveClaimInTransaction(context.tx, claimId, context.actor.userId, now);
    await writeClaimAuditRow(context, CLAIM_STAFF_AUDIT_EVENTS.approved, {
      note,
      metadata: { claimId },
    });
    const noticeFacts: ClaimApprovalNoticeFacts = {
      competitionId: context.repost.id,
      outcome,
      claimantUserId: context.claim.claimantUserId,
      claimAction: context.claim.claimAction,
      posterUserId: posterOf(context.repost),
    };
    return {
      outcome,
      searchSync: searchSyncAfterApproval(outcome),
      removedImageKeys: [],
      removedGuidebookFiles: [],
      tellAfterCommit: () => enqueueClaimApprovalNotices(noticeFacts),
    };
  });

/** Refuses a pending or disputed claim. The repost does not change. */
export const refuseClaim = (
  actorUserId: string,
  claimId: string,
  note: string | null,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<FinishedDecision> =>
  runClaimDecision(actorUserId, claimId, db, async (context) => {
    await assertOperatorIsNotTiedToClaims(context, [context.claim]);
    await setClaimDecision(context, claimId, ["pending", "disputed"], "refused", now);
    await writeClaimAuditRow(context, CLAIM_STAFF_AUDIT_EVENTS.refused, {
      note,
      metadata: { claimId },
    });
    return refusedResult(context, note);
  });

// ── Deciding a dispute ───────────────────────────────────────────────────────────────────────

// A dispute needs a disputed claim and the approved claim it competes with.
const readApprovedClaimOfDispute = async ({ tx, claim }: ClaimContext): Promise<ClaimRow> => {
  if (claim.status !== "disputed") throw claimNotDisputedError();
  const [approved] = await tx
    .select()
    .from(repostClaims)
    .where(
      and(eq(repostClaims.competitionId, claim.competitionId), eq(repostClaims.status, "approved")),
    )
    .limit(1);
  if (!approved) throw claimNotDisputedError();
  return approved;
};

/** Keeps the first claim: the disputed claim is refused and the repost stands as it is. */
export const keepFirstClaim = (
  actorUserId: string,
  disputedClaimId: string,
  note: string | null,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<FinishedDecision> =>
  runClaimDecision(actorUserId, disputedClaimId, db, async (context) => {
    const approvedClaim = await readApprovedClaimOfDispute(context);
    await assertOperatorIsNotTiedToClaims(context, [context.claim, approvedClaim]);
    await setClaimDecision(context, disputedClaimId, ["disputed"], "refused", now);
    await writeClaimAuditRow(context, CLAIM_STAFF_AUDIT_EVENTS.disputeKept, {
      note,
      metadata: { claimId: disputedClaimId },
    });
    return refusedResult(context, note);
  });

const restoreFirstError = (): RepostError =>
  new RepostError(
    "repost_claim_restore_first",
    409,
    "Pulihkan repost ini dulu sebelum membatalkan klaim pertama.",
  );

const takedownFinalError = (): RepostError =>
  new RepostError(
    "repost_claim_takedown_final",
    409,
    "Repost ini diturunkan atas permintaan. Klaim pertama hanya bisa dipertahankan atau ditolak.",
  );

// A takedown that is not the first claim's own, or one that can no longer be undone, is staff's to
// restore or is final. The overturn would otherwise clear it or fail half way, and the refusal says
// which of the two it is.
const assertNoTakedownOtherThanClaim = (repost: RepostRow, now: Date): void => {
  if (repost.takenDownAt === null || canStillUndoClaimTakedown(repost, now)) return;
  throw isRestorable(repost, now) ? restoreFirstError() : takedownFinalError();
};

// Runs the approval of the dispute on a row the first claim no longer marks, so the dispute is
// approved by the same checks, move, takedown and notice rules as any other approval.
const approveDisputeOnClearedRow = async (
  { tx, claim, actor }: ClaimContext,
  now: Date,
  checks: ApprovalChecks = {},
): Promise<{ searchSync: SearchSyncAction | null }> => {
  const outcome = await approveClaimInTransaction(tx, claim.id, actor.userId, now, checks);
  return { searchSync: searchSyncAfterApproval(outcome) };
};

const clearClaimColumns = async (
  tx: TransactionClient,
  repostId: string,
  now: Date,
): Promise<void> => {
  await tx
    .update(competitions)
    .set({ claimedAt: null, claimedByUserId: null, updatedAt: now })
    .where(eq(competitions.id, repostId));
};

// After an overturned claim no email claim passes at once until a person types the website again.
const emptyTypedWebsite = async (
  tx: TransactionClient,
  repostId: string,
  now: Date,
): Promise<void> => {
  await tx
    .update(competitions)
    .set({ organizerWebsiteTypedUrl: null, updatedAt: now })
    .where(eq(competitions.id, repostId));
};

// The first claim moved the repost. A move dispute moves it again from the first claimant's
// workspace. A take_down dispute first brings it back to the house workspace, so the takedown does
// not leave it standing in the workspace of the claimant who lost.
const approveDisputeAfterMove = async (
  context: ClaimContext,
  now: Date,
): Promise<{ searchSync: SearchSyncAction | null }> => {
  const { tx, repost, claim } = context;
  if (claim.claimAction === "take_down") {
    const houseInstitutionId = await loadHouseWorkspaceId(tx);
    await moveRepostBackToHouseWorkspace(tx, repost, houseInstitutionId, now);
    return approveDisputeOnClearedRow(context, now);
  }
  await clearClaimColumns(tx, repost.id, now);
  return approveDisputeOnClearedRow(context, now, { currentWorkspaceMayBeSuspended: true });
};

// The first claim took the repost down. The takedown, the link release and the claim are cleared, a
// move dispute needs its links free as a restore does, and the dispute is then approved.
const approveDisputeAfterTakeDown = async (
  context: ClaimContext,
  now: Date,
): Promise<{ searchSync: SearchSyncAction | null }> => {
  const { tx, repost, claim } = context;
  await tx
    .update(competitions)
    .set({
      takenDownAt: null,
      takenDownKind: null,
      takenDownReason: null,
      takenDownByUserId: null,
      linksReleasedAt: null,
      linksReleasedByUserId: null,
      claimedAt: null,
      claimedByUserId: null,
      updatedAt: now,
    })
    .where(eq(competitions.id, repost.id));
  if (claim.claimAction === "move") {
    await assertStoredRepostLinksFree(tx, repost, { isStaffWrite: true });
  }
  return approveDisputeOnClearedRow(context, now);
};

const everyCabangHasItsOwnDescription = async (
  tx: TransactionClient,
  repostId: string,
): Promise<boolean> => {
  const cabang = await loadRepostCategories(tx, repostId);
  if (cabang.length === 0) return false;
  return cabang.every((entry) => (entry.description ?? "").trim() !== "");
};

const emptyDescriptionOfRow = async (
  tx: TransactionClient,
  repostId: string,
  now: Date,
): Promise<void> => {
  await tx
    .update(competitions)
    .set({ description: "", updatedAt: now })
    .where(eq(competitions.id, repostId));
};

// A repost whose cabang and guidebooks staff correct nothing of is not moved. While its values
// stand on the row, the page shows them from there, so the row keeps them. The general description
// is the exception: the page shows it only for a cabang without one, so it is emptied once every
// cabang has its own.
const applyOverturnCorrections = async (
  context: ClaimContext,
  corrections: OverturnCorrections,
  now: Date,
): Promise<{
  removedImageKeys: string[];
  removedGuidebookFiles: StoredGuidebookObject[];
  cabangFields: string[];
  isGuidebookListChanged: boolean;
}> => {
  const { tx, repost } = context;
  const current = await readRepostRow(tx, repost.id);
  const currentContext: ModerationContext = { ...context, repost: current };
  const correctsValues =
    Object.keys(corrections.categories).length > 0 || corrections.guidebooks.length > 0;
  const corrected = correctsValues
    ? await storeCabangCorrections(tx, current, corrections.categories, corrections.guidebooks)
    : { cabangFields: [], isGuidebookListChanged: false, removedGuidebookFiles: [] };
  const images = await removeImagesAndCloseGap(currentContext, corrections.removeImageIds);
  const afterCorrections = await readRepostRow(tx, repost.id);
  if (afterCorrections.cabangFieldsMovedAt !== null) {
    await clearGeneralValuesOfRow(currentContext, now);
  } else if (await everyCabangHasItsOwnDescription(tx, repost.id)) {
    await emptyDescriptionOfRow(tx, repost.id, now);
  }
  return { removedImageKeys: images.removedKeys, ...corrected };
};

/**
 * Overturns the first claim in favour of the disputed one. The first claim becomes overturned, the
 * repost moves again or is taken down as the dispute chose, every contact is deleted and the
 * corrections are applied, all in one transaction.
 */
export const overturnFirstClaim = (
  actorUserId: string,
  disputedClaimId: string,
  note: string,
  corrections: OverturnCorrections,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<FinishedDecision> =>
  runClaimDecision(actorUserId, disputedClaimId, db, async (context) => {
    const approvedClaim = await readApprovedClaimOfDispute(context);
    await assertOperatorIsNotTiedToClaims(context, [context.claim, approvedClaim]);
    assertNoTakedownOtherThanClaim(context.repost, now);
    const previousInstitutionId = context.repost.institutionId;
    // Both claims keep the listing on air, so its links must still be free for the new owner. A
    // dispute after a takedown checks them on its own path.
    if (approvedClaim.claimAction === "move" && context.claim.claimAction === "move") {
      await assertStoredRepostLinksFree(context.tx, context.repost, { isStaffWrite: true });
    }

    await setClaimDecision(context, approvedClaim.id, ["approved"], "overturned", now);
    const { searchSync } =
      approvedClaim.claimAction === "move"
        ? await approveDisputeAfterMove(context, now)
        : await approveDisputeAfterTakeDown(context, now);
    await context.tx
      .delete(competitionContacts)
      .where(eq(competitionContacts.competitionId, context.repost.id));
    await removeReaderNotes(context.tx, [context.repost.id]);
    await emptyTypedWebsite(context.tx, context.repost.id, now);
    const emptiedTypedWebsite = context.repost.organizerWebsiteTypedUrl !== null;
    const corrected = await applyOverturnCorrections(context, corrections, now);

    await writeClaimAuditRow(context, CLAIM_STAFF_AUDIT_EVENTS.overturned, {
      note,
      metadata: {
        claimId: disputedClaimId,
        overturnedClaimId: approvedClaim.id,
        previousInstitutionId,
        cabangFields: corrected.cabangFields,
        ...(corrected.isGuidebookListChanged ? { guidebookListChanged: true } : {}),
        ...(emptiedTypedWebsite ? { typedWebsiteEmptied: true } : {}),
      },
    });
    return {
      outcome: "overturned",
      searchSync,
      removedImageKeys: corrected.removedImageKeys,
      removedGuidebookFiles: corrected.removedGuidebookFiles,
      tellAfterCommit: () =>
        enqueueClaimOverturnNotices({
          competitionId: context.repost.id,
          overturnedClaimantUserId: approvedClaim.claimantUserId,
          disputedClaimantUserId: context.claim.claimantUserId,
          disputedClaimAction: context.claim.claimAction,
        }),
    };
  });

const applyDecision = (
  actorUserId: string,
  claimId: string,
  decision: ClaimStaffDecision,
  db: Database,
  now: Date,
): Promise<FinishedDecision> => {
  if (decision.action === "approve") {
    return approveClaimAsStaff(actorUserId, claimId, decision.note, db, now);
  }
  if (decision.action === "refuse")
    return refuseClaim(actorUserId, claimId, decision.note, db, now);
  if (decision.action === "keep")
    return keepFirstClaim(actorUserId, claimId, decision.note, db, now);
  return overturnFirstClaim(actorUserId, claimId, decision.note, decision.corrections, db, now);
};

/** Parses the body of a decision and runs it. The caller asks for the search update after this returns. */
export const decideClaimAsStaff = async (
  actorUserId: string,
  claimId: string,
  decisionInput: unknown,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<{
  claim: { id: string; outcome: ClaimDecisionOutcome };
  searchSync: SearchSync | null;
}> => {
  const decision = parseClaimStaffDecision(decisionInput);
  const { outcome, searchSync } = await applyDecision(actorUserId, claimId, decision, db, now);
  return { claim: { id: claimId, outcome }, searchSync };
};

// ── Reading a document ───────────────────────────────────────────────────────────────────────

/**
 * A short-lived address to read one document of a claim from, with the opening audited. The claim's
 * documents are reachable only through this function.
 */
export const createClaimDocumentReadUrl = (
  actorUserId: string,
  claimId: string,
  documentIndex: number,
  db: Database = getDb(),
): Promise<{ url: string }> =>
  db.transaction(async (tx) => {
    const actor = await resolvePlatformOpsActor(tx, actorUserId);
    const competitionId = await findCompetitionIdOfClaim(tx, claimId);
    const repost = await readRepostRow(tx, competitionId);
    const claim = await readClaimOfCompetition(tx, claimId, competitionId);
    await assertOperatorIsNotTiedToClaims({ tx, actor, repost }, [claim]);

    const documentKey = claim.documentR2Keys[documentIndex];
    if (documentKey === undefined) throw documentNotFoundError();
    if (!isR2Available()) throw storageUnavailableError();
    const url = await generatePresignedGetUrl(documentKey, DOCUMENT_URL_EXPIRY_SECONDS, {
      responseContentDisposition: "inline",
    });
    await writeAuditRow({ tx, actor, repost }, CLAIM_STAFF_AUDIT_EVENTS.documentOpened, {
      metadata: { claimId, documentIndex },
    });
    return { url };
  });

// ── The klaim tab ────────────────────────────────────────────────────────────────────────────

const targetInstitution = alias(institutions, "claim_target_institution");

type OpenClaimRow = {
  id: string;
  status: ClaimRow["status"];
  method: ClaimMethod;
  claimAction: ClaimRow["claimAction"];
  proofValue: string | null;
  createdAt: Date;
  documentR2Keys: string[];
  claimantName: string | null;
  claimantEmail: string;
  targetName: string | null;
  targetSlug: string | null;
  competitionId: string;
  title: string;
  competitionSlug: string;
  workspaceSlug: string;
  channel: RepostChannel;
  repostOrigin: RepostRow["repostOrigin"];
  sourcePlatform: RepostRow["sourcePlatform"];
  sourceAccount: string | null;
  originalPostUrl: string | null;
  organizerWebsiteUrl: string | null;
  organizerWebsiteTypedUrl: string | null;
};

const selectOpenClaims = (tx: TransactionClient): Promise<OpenClaimRow[]> =>
  tx
    .select({
      id: repostClaims.id,
      status: repostClaims.status,
      method: repostClaims.method,
      claimAction: repostClaims.claimAction,
      proofValue: repostClaims.proofValue,
      createdAt: repostClaims.createdAt,
      documentR2Keys: repostClaims.documentR2Keys,
      claimantName: users.name,
      claimantEmail: users.email,
      targetName: targetInstitution.displayName,
      targetSlug: targetInstitution.slug,
      competitionId: competitions.id,
      title: competitions.title,
      competitionSlug: competitions.slug,
      workspaceSlug: institutions.slug,
      channel: competitions.channel,
      repostOrigin: competitions.repostOrigin,
      sourcePlatform: competitions.sourcePlatform,
      sourceAccount: competitions.sourceAccount,
      originalPostUrl: competitions.originalPostUrl,
      organizerWebsiteUrl: competitions.organizerWebsiteUrl,
      organizerWebsiteTypedUrl: competitions.organizerWebsiteTypedUrl,
    })
    .from(repostClaims)
    .innerJoin(users, eq(users.id, repostClaims.claimantUserId))
    .innerJoin(competitions, eq(competitions.id, repostClaims.competitionId))
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .leftJoin(targetInstitution, eq(targetInstitution.id, repostClaims.targetInstitutionId))
    .where(inArray(repostClaims.status, ["pending", "disputed"]))
    .orderBy(asc(repostClaims.createdAt), asc(repostClaims.id));

type ApprovedClaimView = NonNullable<ClaimQueueItem["approvedClaim"]>;

const readApprovedClaimsByCompetition = async (
  tx: TransactionClient,
  competitionIds: readonly string[],
): Promise<Map<string, ApprovedClaimView>> => {
  if (competitionIds.length === 0) return new Map();
  const rows = await tx
    .select({
      competitionId: repostClaims.competitionId,
      id: repostClaims.id,
      claimAction: repostClaims.claimAction,
      claimantName: users.name,
    })
    .from(repostClaims)
    .innerJoin(users, eq(users.id, repostClaims.claimantUserId))
    .where(
      and(
        inArray(repostClaims.competitionId, [...competitionIds]),
        eq(repostClaims.status, "approved"),
      ),
    );
  return new Map(
    rows.map((row) => [
      row.competitionId,
      { id: row.id, claimantName: row.claimantName, claimAction: row.claimAction },
    ]),
  );
};

// The audit rows of the repost are found by the competition id in their metadata, because they sit
// on whichever workspace owned the repost when the edit was saved.
const readSourceChangeTimesAfterPublish = async (
  tx: TransactionClient,
  competitionIds: readonly string[],
): Promise<Map<string, Date>> => {
  if (competitionIds.length === 0) return new Map();
  const sourceFieldNames = sql.join(
    SOURCE_FIELDS_LOCKED_BY_CLAIM.map((field) => sql`${field}`),
    sql`, `,
  );
  const rows = await tx
    .select({
      competitionId: competitions.id,
      changedAt: sql<Date>`max(${institutionAuditLogs.createdAt})`.mapWith(
        institutionAuditLogs.createdAt,
      ),
    })
    .from(institutionAuditLogs)
    .innerJoin(
      competitions,
      sql`${competitions.id} = ${institutionAuditLogs.metadata} ->> 'competitionId'`,
    )
    .where(
      and(
        inArray(competitions.id, [...competitionIds]),
        eq(institutionAuditLogs.action, MANUAL_REPOST_AUDIT_ACTIONS.updated),
        gt(institutionAuditLogs.createdAt, competitions.publishedAt),
        sql`jsonb_exists_any(${institutionAuditLogs.metadata} -> 'fields', ARRAY[${sourceFieldNames}]::text[])`,
      ),
    )
    .groupBy(competitions.id);
  return new Map(rows.map((row) => [row.competitionId, row.changedAt]));
};

// True while the domain a claim by organisation email was filed with still matches the website the
// repost holds.
const holdsMatchingEmail = ({ method, proofValue, organizerWebsiteUrl }: OpenClaimRow): boolean => {
  if (method !== "organization_email") return false;
  if (proofValue === null || organizerWebsiteUrl === null) return false;
  return organizationEmailMatch(proofValue, organizerWebsiteUrl) !== null;
};

// The line about the website of a claim with a matching email: where it came from, or that its host
// is shared. Null when neither says anything.
const websiteOriginLineOf = (row: OpenClaimRow): string | null => {
  if (row.repostOrigin === "instagram_worker") return STAFF_CHECK_LINES.websiteFromReader;
  if (row.channel !== "staff_repost" || row.organizerWebsiteUrl === null) return null;
  if (!isWebsiteHostTyped(row.organizerWebsiteUrl, row.organizerWebsiteTypedUrl)) {
    return STAFF_CHECK_LINES.websiteNotTyped;
  }
  const host = normalizedWebsiteHostOf(row.organizerWebsiteUrl);
  if (host !== null && isSharedHost(host)) return STAFF_CHECK_LINES.websiteOnSharedHost;
  return null;
};

const staffCheckLineOf = (row: OpenClaimRow): string | null => {
  if (row.method === "instagram_bio") return STAFF_CHECK_LINES.instagramBio;
  if (!holdsMatchingEmail(row)) return STAFF_CHECK_LINES.contactThroughOwnChannel;
  return websiteOriginLineOf(row);
};

const toClaimQueueItem = async (
  tx: TransactionClient,
  row: OpenClaimRow,
  approvedClaims: ReadonlyMap<string, ApprovedClaimView>,
  sourceChangeTimes: ReadonlyMap<string, Date>,
): Promise<ClaimQueueItem> => {
  const isDisputed = row.status === "disputed";
  const target =
    row.targetName === null || row.targetSlug === null
      ? null
      : { displayName: row.targetName, publicPath: `/institution/${row.targetSlug}` };
  return {
    id: row.id,
    status: isDisputed ? "disputed" : "pending",
    method: row.method,
    claimAction: row.claimAction,
    proofValue: row.proofValue,
    emailDomainMatchesWebsite: holdsMatchingEmail(row),
    createdAt: row.createdAt,
    documentCount: row.documentR2Keys.length,
    claimantName: row.claimantName,
    claimantEmail: row.claimantEmail,
    target,
    competition: {
      id: row.competitionId,
      title: row.title,
      publicPath: `/competitions/${row.workspaceSlug}/${row.competitionSlug}`,
      channel: row.channel,
      sourcePlatform: row.sourcePlatform,
      sourceAccount: row.sourceAccount,
      originalPostUrl: row.originalPostUrl,
      organizerWebsiteUrl: row.organizerWebsiteUrl,
    },
    manualRepostMark: row.channel === "manual_repost" ? MANUAL_REPOST_MARK : null,
    sourceChangedAfterPublishAt: sourceChangeTimes.get(row.competitionId) ?? null,
    staffCheck: staffCheckLineOf(row),
    approvedClaim: isDisputed ? (approvedClaims.get(row.competitionId) ?? null) : null,
    overturnContent: isDisputed ? await loadRepostContent(tx, row.competitionId) : null,
  };
};

export type ClaimQueueSection = "pending" | "disputed";

export const isClaimQueueSection = (value: unknown): value is ClaimQueueSection =>
  value === "pending" || value === "disputed";

// Each group keeps the order it came in.
const withMatchedEmailClaimsFirst = (rows: readonly OpenClaimRow[]): OpenClaimRow[] => {
  const matched = rows.filter(holdsMatchingEmail);
  const others = rows.filter((row) => !holdsMatchingEmail(row));
  return [...matched, ...others];
};

/**
 * One page of the claims of one status and how many claims have that status. The pending claims
 * with a matching organisation email stand first, and each group is oldest first. The disputed
 * claims are oldest first. The reads per claim run only for the page.
 */
export const listClaimQueueSection = (
  actorUserId: string,
  section: ClaimQueueSection,
  page: number,
  db: Database = getDb(),
  pageSize: number = QUEUE_PAGE_SIZE,
): Promise<{ claims: ClaimQueueItem[]; total: number }> =>
  db.transaction(async (tx) => {
    await resolvePlatformOpsActor(tx, actorUserId);
    const rowsOfStatus = (await selectOpenClaims(tx)).filter((row) => row.status === section);
    const orderedRows =
      section === "pending" ? withMatchedEmailClaimsFirst(rowsOfStatus) : rowsOfStatus;
    const { entries: rows, total } = sliceToQueuePage(orderedRows, page, pageSize);
    const approvedClaims = await readApprovedClaimsByCompetition(
      tx,
      rows.filter((row) => row.status === "disputed").map((row) => row.competitionId),
    );
    const sourceChangeTimes = await readSourceChangeTimesAfterPublish(
      tx,
      rows.map((row) => row.competitionId),
    );
    const claims: ClaimQueueItem[] = [];
    for (const row of rows) {
      claims.push(await toClaimQueueItem(tx, row, approvedClaims, sourceChangeTimes));
    }
    return { claims, total };
  });

/** How many claims wait on staff for a first decision. A disputed claim is not counted. */
export const countPendingClaims = (actorUserId: string, db: Database = getDb()): Promise<number> =>
  db.transaction(async (tx) => {
    await resolvePlatformOpsActor(tx, actorUserId);
    const openClaims = await selectOpenClaims(tx);
    return openClaims.filter((claim) => claim.status === "pending").length;
  });

/** The claims that wait on staff and the disputed ones, oldest first. */
export const listClaimQueue = (
  actorUserId: string,
  db: Database = getDb(),
): Promise<ClaimQueueItem[]> =>
  db.transaction(async (tx) => {
    await resolvePlatformOpsActor(tx, actorUserId);
    const rows = await selectOpenClaims(tx);
    const disputedCompetitionIds = rows
      .filter((row) => row.status === "disputed")
      .map((row) => row.competitionId);
    const approvedClaims = await readApprovedClaimsByCompetition(tx, disputedCompetitionIds);
    const sourceChangeTimes = await readSourceChangeTimesAfterPublish(
      tx,
      rows.map((row) => row.competitionId),
    );
    const items: ClaimQueueItem[] = [];
    for (const row of rows) {
      items.push(await toClaimQueueItem(tx, row, approvedClaims, sourceChangeTimes));
    }
    return items;
  });
