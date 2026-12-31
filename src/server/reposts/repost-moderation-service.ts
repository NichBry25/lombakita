import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-moderation-service");

import { and, asc, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionReports,
  competitionImages,
  competitions,
  institutions,
  competitionContacts,
  repostGuidebookFiles,
  repostTakedownRequests,
} from "@/server/db/schema";
import {
  assertOperatorHasNoInstitutionRelationship,
  OPERATOR_ACTOR_CONFLICTED_ACTION_MESSAGE,
} from "@/server/institution-verification/operator-institution-conflict";
import {
  OperatorActorError,
  resolvePlatformOpsActor,
  type ResolvedPlatformOpsActor,
} from "@/server/platform-ops/operator-actor";
import {
  loadViewedRepostCabang,
  parseCabangCorrections,
  parseGuidebookCorrections,
  parseStageCorrections,
  storeCabangCorrections,
  type CabangCorrections,
  type GuidebookCorrection,
  type StageCorrection,
} from "@/server/reposts/repost-cabang-corrections";
import type { RepostPrizeRow } from "@/server/reposts/repost-category-fields";
import {
  removeReaderNotes,
  removeRegistrationContacts,
} from "@/server/reposts/repost-category-store";
import { readRepostRow } from "@/server/reposts/repost-claim-approval";
import { canStillUndoClaimTakedown, isTakenDownByClaim } from "@/server/reposts/repost-claim-undo";
import { isBody, readText, type Body } from "@/server/reposts/repost-body-readers";
import { REPOST_VALUE_WORDS } from "@/lib/language/words/repost-value-words";
import { invalidRepostValue, RepostError } from "@/server/reposts/repost-error";
import type { RepostRow } from "@/server/reposts/repost-fields";
import { loadRepostGuidebooks } from "@/server/reposts/repost-guidebook-list";
import { loadRepostStages, type RepostStageInput } from "@/server/reposts/repost-stages";
import {
  deleteGuidebookObjectsAfterCommit,
  removeEveryGuidebookFile,
  type StoredGuidebookObject,
} from "@/server/reposts/repost-guidebook-store";
import {
  deleteObjectAfterCommit,
  listCompetitionImages,
  rewriteImagesInOrder,
  type CompetitionImageView,
} from "@/server/competitions/competition-image-service";
import { assertStoredRepostLinksFree } from "@/server/reposts/repost-link-guard";
import {
  assertRepostNotTakenDown,
  withDatabaseRefusalsMapped,
  writeAuditRow,
  type TransactionClient,
} from "@/server/reposts/repost-staff-mutation";
import {
  enqueueTakedownNotice,
  posterOf,
  type TakedownNoticeKind,
} from "@/server/reposts/repost-notice-enqueue";
import {
  assertRepostWorkspaceNotSuspended,
  loadRepostForUpdate,
} from "@/server/reposts/repost-store";
import {
  closeEveryOpenRequestOfRepost,
  planStaffTakedown,
} from "@/server/reposts/repost-takedown-kind";
import { searchSyncOf, type SearchSync } from "@/server/reposts/repost-write-steps";
import { QUEUE_PAGE_SIZE, sliceToQueuePage } from "@/lib/pagination/queue-page";

export const REPOST_MODERATION_AUDIT_EVENTS = {
  takedownRequestDecided: "platform_ops_repost_takedown_request_decided",
  takenDown: "platform_ops_repost_moderation_taken_down",
  linksReleased: "platform_ops_repost_links_released",
  restored: "platform_ops_repost_restored",
} as const;

const MAX_NOTE_LENGTH = 1000;
const NOTE_FIELD = { key: "note", label: "Catatan" };

export type TakedownDecision =
  | { action: "take_down"; note: string; releaseLinks: boolean }
  | {
      action: "remove_contact";
      note: string | null;
      // Staff's pick among the contacts of the repost, used only when the request's own contact is gone.
      contactId: string | null;
      removeImageIds: string[];
      categories: CabangCorrections;
      guidebooks: GuidebookCorrection[];
      stages: StageCorrection[];
    }
  | { action: "dismiss"; note: string | null };

export type TakedownQueueContact = { id: string; name: string; roleLabel: string | null };

export type TakedownQueueGuidebookFile = {
  id: string;
  fileName: string;
  uploadedAt: Date;
  // Null while the public file address would answer that the file does not exist.
  openPath: string | null;
};

export type TakedownQueueCabang = {
  id: string;
  title: string;
  description: string | null;
  registrationUrl: string | null;
  registrationInstructions: string | null;
  prizes: RepostPrizeRow[];
  locationCity: string | null;
  // One entry per price row, "" for a price without a name.
  feeWaveNames: string[];
};

/** One entry of the guidebook list, a link or a file. */
export type TakedownQueueGuidebook = {
  name: string;
  url: string | null;
  file: TakedownQueueGuidebookFile | null;
};

export type TakedownQueueRepostContent = {
  images: CompetitionImageView[];
  categories: TakedownQueueCabang[];
  guidebooks: TakedownQueueGuidebook[];
  stages: RepostStageInput[];
};

export type TakedownQueueRequest = {
  id: string;
  competitionId: string;
  title: string;
  publicPath: string;
  channel: RepostRow["channel"];
  scope: "whole_listing" | "own_contact_only";
  requesterEmail: string;
  reason: string;
  createdAt: Date;
  // Only for own_contact_only. Null when the contact the request named no longer exists.
  contact: TakedownQueueContact | null;
  // The contacts staff may pick from when `contact` is null. Empty otherwise.
  contactChoices: TakedownQueueContact[];
  // Only for own_contact_only: what staff may correct in the same action.
  repostContent: TakedownQueueRepostContent | null;
};

export type TakedownQueueRepost = {
  competitionId: string;
  title: string;
  channel: RepostRow["channel"];
  takenDownKind: NonNullable<RepostRow["takenDownKind"]>;
  takenDownAt: Date;
  linksReleasedAt: Date | null;
  // True while a take_down claim stands behind an organizer_request takedown that can still be undone.
  takenDownByClaim: boolean;
};

export type TakedownQueue = { requests: TakedownQueueRequest[]; takenDown: TakedownQueueRepost[] };

export type ModerationContext = {
  tx: TransactionClient;
  actor: ResolvedPlatformOpsActor;
  repost: RepostRow;
};

export const readRequiredNote = (body: Body): string => {
  const note = readText(body, "note", NOTE_FIELD, MAX_NOTE_LENGTH);
  if (note !== null) return note;
  throw invalidRepostValue("note", REPOST_VALUE_WORDS.id.fixed.note_missing, {
    reason: "note_missing",
  });
};

export const readOptionalNote = (body: Body): string | null =>
  readText(body, "note", NOTE_FIELD, MAX_NOTE_LENGTH);

const readReleaseLinks = (body: Body): boolean => {
  const { releaseLinks } = body;
  if (releaseLinks === undefined) return false;
  if (typeof releaseLinks !== "boolean") {
    throw invalidRepostValue("releaseLinks", "Pilihan bebaskan tautan tidak valid.");
  }
  return releaseLinks;
};

const readChosenContactId = (body: Body): string | null => {
  const { contactId } = body;
  if (contactId === undefined || contactId === null) return null;
  if (typeof contactId !== "string") throw invalidRepostValue("contactId", "Kontak tidak valid.");
  return contactId;
};

export const readImageIds = (body: Body): string[] => {
  const { removeImageIds } = body;
  if (removeImageIds === undefined) return [];
  if (!Array.isArray(removeImageIds) || !removeImageIds.every((id) => typeof id === "string")) {
    throw invalidRepostValue("removeImageIds", "Daftar gambar tidak valid.");
  }
  return removeImageIds;
};

const parseTakedownDecision = (input: unknown): TakedownDecision => {
  if (!isBody(input)) throw invalidRepostValue("body", "Isi permintaan tidak valid.");
  if (input.action === "take_down") {
    return {
      action: "take_down",
      note: readRequiredNote(input),
      releaseLinks: readReleaseLinks(input),
    };
  }
  if (input.action === "remove_contact") {
    return {
      action: "remove_contact",
      note: readOptionalNote(input),
      contactId: readChosenContactId(input),
      removeImageIds: readImageIds(input),
      categories: parseCabangCorrections(input),
      guidebooks: parseGuidebookCorrections(input),
      stages: parseStageCorrections(input),
    };
  }
  if (input.action === "dismiss") return { action: "dismiss", note: readOptionalNote(input) };
  throw invalidRepostValue("action", "Pilih keputusan untuk permintaan ini.");
};

export const operatorIsPosterError = (): OperatorActorError =>
  new OperatorActorError(
    "operator_actor_is_target",
    403,
    "Akun ini tidak bisa memutuskan repost yang diunggahnya sendiri.",
  );

export const assertOperatorDidNotPostRepost = (
  actor: ResolvedPlatformOpsActor,
  repost: RepostRow,
): void => {
  if (repost.channel === "manual_repost" && repost.createdByUserId === actor.userId) {
    throw operatorIsPosterError();
  }
};

// Every staff decision on a repost runs here. canEditRepost is not asked: staff decide manual and
// claimed reposts too, and the operator conflict rules take its place.
const runModeration = <T>(
  actorUserId: string,
  competitionId: string,
  db: Database,
  work: (context: ModerationContext) => Promise<T>,
): Promise<T> =>
  withDatabaseRefusalsMapped(() =>
    db.transaction(async (tx) => {
      const actor = await resolvePlatformOpsActor(tx, actorUserId);
      const repost = await loadRepostForUpdate(tx, competitionId);
      await assertOperatorHasNoInstitutionRelationship(
        tx,
        actor,
        repost.institutionId,
        OPERATOR_ACTOR_CONFLICTED_ACTION_MESSAGE,
      );
      assertOperatorDidNotPostRepost(actor, repost);
      return work({ tx, actor, repost });
    }),
  );

const requestNotOpenError = (): RepostError =>
  new RepostError("repost_request_not_open", 409, "Permintaan ini sudah diputuskan.");

const contactChangedError = (): RepostError =>
  new RepostError("repost_contact_changed", 409, "Kontak sudah berubah.");

type OpenRequestClosure = {
  status: "done" | "dismissed";
  actor: ResolvedPlatformOpsActor;
  now: Date;
};

// The compare-and-set on status is what makes a second decision of one request refuse.
const closeRequest = async (
  { tx, repost }: ModerationContext,
  requestId: string,
  closure: OpenRequestClosure,
) => {
  const [closed] = await tx
    .update(repostTakedownRequests)
    .set({ status: closure.status, decidedByUserId: closure.actor.userId, decidedAt: closure.now })
    .where(
      and(
        eq(repostTakedownRequests.id, requestId),
        eq(repostTakedownRequests.competitionId, repost.id),
        eq(repostTakedownRequests.status, "open"),
      ),
    )
    .returning();
  if (!closed) throw requestNotOpenError();
  return closed;
};

type TakedownWrite = {
  kind: "organizer_request" | "staff";
  reason: string;
  releaseLinks: boolean;
  now: Date;
};

// Every takedown deletes the contact rows in the same transaction. The text and the links, which can
// name a person too, stay hidden from the public while the takedown can be undone.
const writeTakedown = async (
  { tx, actor, repost }: ModerationContext,
  write: TakedownWrite,
): Promise<void> => {
  assertRepostNotTakenDown(repost);
  const linkRelease = write.releaseLinks
    ? { linksReleasedAt: write.now, linksReleasedByUserId: actor.userId }
    : {};
  const [taken] = await tx
    .update(competitions)
    .set({
      takenDownAt: write.now,
      takenDownKind: write.kind,
      takenDownReason: write.reason,
      takenDownByUserId: actor.userId,
      updatedAt: write.now,
      ...linkRelease,
    })
    .where(and(eq(competitions.id, repost.id), isNull(competitions.takenDownAt)))
    .returning({ id: competitions.id });
  if (!taken) {
    throw new RepostError("repost_already_taken_down", 409, "Repost ini sudah diturunkan.");
  }
  await tx.delete(competitionContacts).where(eq(competitionContacts.competitionId, repost.id));
};

const deleteRepostContact = async (
  { tx }: ModerationContext,
  competitionId: string,
  contactId: string,
): Promise<boolean> => {
  const deleted = await tx
    .delete(competitionContacts)
    .where(
      and(
        eq(competitionContacts.id, contactId),
        eq(competitionContacts.competitionId, competitionId),
      ),
    )
    .returning({ id: competitionContacts.id });
  return deleted.length > 0;
};

// The contact the request named, or the one staff picked when an edit of the poster detached the
// request from it. Either is deleted only from the contacts of this repost.
const deleteNamedContact = async (
  context: ModerationContext,
  request: { competitionId: string; contactId: string | null },
  chosenContactId: string | null,
): Promise<string> => {
  const contactId = request.contactId ?? chosenContactId;
  if (contactId === null) throw contactChangedError();
  const isDeleted = await deleteRepostContact(context, request.competitionId, contactId);
  if (!isDeleted) throw contactChangedError();
  return contactId;
};

export const removeImagesAndCloseGap = async (
  { tx, repost }: ModerationContext,
  imageIds: readonly string[],
): Promise<{ removedIds: string[]; removedKeys: string[] }> => {
  if (imageIds.length === 0) return { removedIds: [], removedKeys: [] };
  const images = await tx
    .select()
    .from(competitionImages)
    .where(eq(competitionImages.competitionId, repost.id))
    .orderBy(asc(competitionImages.position));
  const removed = images.filter((image) => imageIds.includes(image.id));
  if (removed.length !== new Set(imageIds).size) {
    throw new RepostError("repost_image_not_found", 404, "Gambar tidak ditemukan.");
  }
  const kept = images.filter((image) => !imageIds.includes(image.id));
  await rewriteImagesInOrder(tx, repost.id, kept);
  return {
    removedIds: removed.map((image) => image.id),
    removedKeys: removed.map((image) => image.r2Key),
  };
};

// Once the values stand on the cabang, the general description and the guidebook link of the row are
// kept nowhere, so nothing staff removed can be read from them again.
export const clearGeneralValuesOfRow = async (
  { tx, repost }: ModerationContext,
  now: Date,
): Promise<void> => {
  await tx
    .update(competitions)
    .set({ description: "", guidebookUrl: null, updatedAt: now })
    .where(eq(competitions.id, repost.id));
};

type DecisionOutcome = {
  status: "done" | "dismissed";
  searchSync: "upsert" | "remove" | null;
  removedImageKeys: string[];
  removedGuidebookFiles: StoredGuidebookObject[];
  // The poster to tell of a takedown, read inside the transaction. Null when nobody is told.
  posterToTell: string | null;
  // Set only when the poster is told with other words than a plain takedown.
  takedownNoticeKind?: TakedownNoticeKind;
};

const isTakenDownByStaff = (repost: RepostRow): boolean =>
  repost.takenDownAt !== null && repost.takenDownKind === "staff";

// The staff takedown keeps its time and becomes the organiser's, so it is final from now on. The
// links stay as they are unless the decision frees them.
const convertStaffTakedownToOrganizerRequest = async (
  { tx, actor, repost }: ModerationContext,
  decision: Extract<TakedownDecision, { action: "take_down" }>,
  now: Date,
): Promise<void> => {
  const linkRelease = decision.releaseLinks
    ? { linksReleasedAt: now, linksReleasedByUserId: actor.userId }
    : {};
  const [converted] = await tx
    .update(competitions)
    .set({
      takenDownKind: "organizer_request",
      takenDownReason: decision.note,
      takenDownByUserId: actor.userId,
      updatedAt: now,
      ...linkRelease,
    })
    .where(and(eq(competitions.id, repost.id), eq(competitions.takenDownKind, "staff")))
    .returning({ id: competitions.id });
  if (!converted) {
    throw new RepostError("repost_already_taken_down", 409, "Repost ini sudah diturunkan.");
  }
};

const decideTakeDown = async (
  context: ModerationContext,
  requestId: string,
  decision: Extract<TakedownDecision, { action: "take_down" }>,
  now: Date,
): Promise<DecisionOutcome> => {
  const request = await closeRequest(context, requestId, {
    status: "done",
    actor: context.actor,
    now,
  });
  const isConversion = isTakenDownByStaff(context.repost);
  if (isConversion && request.scope !== "whole_listing") {
    throw invalidRepostValue("action", REPOST_VALUE_WORDS.id.fixed.takedown_only_dismiss, {
      reason: "takedown_only_dismiss",
    });
  }
  if (isConversion) {
    await convertStaffTakedownToOrganizerRequest(context, decision, now);
  } else {
    await writeTakedown(context, {
      kind: "organizer_request",
      reason: decision.note,
      releaseLinks: decision.releaseLinks,
      now,
    });
  }
  // A takedown on the organiser's request is final, so no restore can want any of this back.
  const removedGuidebookFiles = await removeEveryGuidebookFile(context.tx, [context.repost.id]);
  await removeRegistrationContacts(context.tx, [context.repost.id]);
  await closeEveryOpenRequestOfRepost(context, now);
  const conversion = isConversion
    ? { convertedFromKind: "staff", previousReason: context.repost.takenDownReason }
    : {};
  await writeAuditRow(context, REPOST_MODERATION_AUDIT_EVENTS.takedownRequestDecided, {
    reason: decision.note,
    metadata: {
      requestId,
      decision: "take_down",
      linksReleased: decision.releaseLinks,
      ...conversion,
    },
  });
  return {
    status: "done",
    searchSync: "remove",
    removedImageKeys: [],
    removedGuidebookFiles,
    posterToTell: posterOf(context.repost),
    ...(isConversion ? { takedownNoticeKind: "poster_takedown_final" as const } : {}),
  };
};

const decideRemoveContact = async (
  context: ModerationContext,
  requestId: string,
  decision: Extract<TakedownDecision, { action: "remove_contact" }>,
  now: Date,
): Promise<DecisionOutcome> => {
  const request = await closeRequest(context, requestId, {
    status: "done",
    actor: context.actor,
    now,
  });
  if (request.scope !== "own_contact_only") {
    throw invalidRepostValue("action", "Hapus kontak hanya untuk permintaan hapus kontak.");
  }
  const contactId = await deleteNamedContact(context, request, decision.contactId);
  const images = await removeImagesAndCloseGap(context, decision.removeImageIds);
  // Runs with no corrections too, because this call is what moves an old listing onto its cabang.
  const corrected = await storeCabangCorrections(
    context.tx,
    context.repost,
    decision.categories,
    decision.guidebooks,
    decision.stages,
  );
  // After the save, which writes the first cabang's guidebook link into the row.
  await clearGeneralValuesOfRow(context, now);
  await removeReaderNotes(context.tx, [context.repost.id]);
  await writeAuditRow(context, REPOST_MODERATION_AUDIT_EVENTS.takedownRequestDecided, {
    reason: decision.note ?? undefined,
    metadata: {
      requestId,
      contactId,
      imageIds: images.removedIds,
      decision: "remove_contact",
      cabangFields: corrected.cabangFields,
      ...(corrected.isGuidebookListChanged ? { guidebookListChanged: true } : {}),
      ...(corrected.isStageListChanged ? { stageListChanged: true } : {}),
    },
  });
  const isLive = context.repost.takenDownAt === null;
  return {
    status: "done",
    searchSync: isLive ? "upsert" : null,
    removedImageKeys: images.removedKeys,
    removedGuidebookFiles: corrected.removedGuidebookFiles,
    posterToTell: null,
  };
};

const decideDismiss = async (
  context: ModerationContext,
  requestId: string,
  decision: Extract<TakedownDecision, { action: "dismiss" }>,
  now: Date,
): Promise<DecisionOutcome> => {
  await closeRequest(context, requestId, { status: "dismissed", actor: context.actor, now });
  await writeAuditRow(context, REPOST_MODERATION_AUDIT_EVENTS.takedownRequestDecided, {
    reason: decision.note ?? undefined,
    metadata: { requestId, decision: "dismiss" },
  });
  return {
    status: "dismissed",
    searchSync: null,
    removedImageKeys: [],
    removedGuidebookFiles: [],
    posterToTell: null,
  };
};

const applyDecision = (
  context: ModerationContext,
  requestId: string,
  decision: TakedownDecision,
  now: Date,
): Promise<DecisionOutcome> => {
  if (decision.action === "take_down") return decideTakeDown(context, requestId, decision, now);
  if (decision.action === "remove_contact") {
    return decideRemoveContact(context, requestId, decision, now);
  }
  return decideDismiss(context, requestId, decision, now);
};

const findCompetitionIdOfRequest = async (db: Database, requestId: string): Promise<string> => {
  const [request] = await db
    .select({ competitionId: repostTakedownRequests.competitionId })
    .from(repostTakedownRequests)
    .where(eq(repostTakedownRequests.id, requestId))
    .limit(1);
  if (!request) throw new RepostError("repost_not_found", 404, "Permintaan tidak ditemukan.");
  return request.competitionId;
};

/**
 * Decides one open takedown request. "Turunkan repost" closes every open request of the
 * competition, "Hapus kontak" deletes the one contact the request named and may correct images and
 * descriptions in the same transaction, and "Tolak" only closes the request.
 * The caller asks for the search update after this returns.
 */
export const decideTakedownRequest = async (
  actorUserId: string,
  requestId: string,
  decisionInput: unknown,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<{
  request: { id: string; status: "done" | "dismissed" };
  searchSync: SearchSync | null;
}> => {
  const decision = parseTakedownDecision(decisionInput);
  const competitionId = await findCompetitionIdOfRequest(db, requestId);
  const outcome = await runModeration(actorUserId, competitionId, db, (context) =>
    applyDecision(context, requestId, decision, now),
  );
  await Promise.all(
    outcome.removedImageKeys.map((r2Key) => deleteObjectAfterCommit(competitionId, r2Key)),
  );
  await deleteGuidebookObjectsAfterCommit(outcome.removedGuidebookFiles);
  await enqueueTakedownNotice(competitionId, outcome.posterToTell, outcome.takedownNoticeKind);
  return {
    request: { id: requestId, status: outcome.status },
    searchSync: searchSyncOf(competitionId, outcome.searchSync),
  };
};

/**
 * Takes a repost down because of the reports on it. Every open report of the competition becomes
 * actioned with the staff note. The links are freed unless the organiser's own request is open or
 * the repost is claimed, as planStaffTakedown decides. An open request stays open for staff to
 * decide. The caller asks for the search update after this returns.
 */
export const takedownRepostForReports = async (
  actorUserId: string,
  competitionId: string,
  noteInput: unknown,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<SearchSync> => {
  const note = readRequiredNote({ note: noteInput });
  const posterToTell = await runModeration(actorUserId, competitionId, db, async (context) => {
    const plan = await planStaffTakedown(context.tx, context.repost);
    await writeTakedown(context, {
      kind: plan.kind,
      reason: note,
      releaseLinks: plan.releaseLinks,
      now,
    });
    const actioned = await context.tx
      .update(competitionReports)
      .set({
        status: "actioned",
        handledByUserId: context.actor.userId,
        handledAt: now,
        handlingNote: note,
      })
      .where(
        and(
          eq(competitionReports.competitionId, competitionId),
          eq(competitionReports.status, "open"),
        ),
      )
      .returning({ id: competitionReports.id });
    await writeAuditRow(context, REPOST_MODERATION_AUDIT_EVENTS.takenDown, {
      reason: note,
      metadata: {
        reportIds: actioned.map((report) => report.id),
        decision: "report_take_down",
        kind: plan.kind,
        linksReleased: plan.releaseLinks,
      },
    });
    return posterOf(context.repost);
  });
  await enqueueTakedownNotice(competitionId, posterToTell);
  return { competitionId, action: "remove" };
};

/**
 * Frees the links of a taken-down repost so the organiser can post the competition again. A second
 * call changes nothing and writes no second audit row.
 */
export const releaseRepostLinks = async (
  actorUserId: string,
  competitionId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<void> => {
  await runModeration(actorUserId, competitionId, db, async (context) => {
    const { tx, actor, repost } = context;
    if (repost.takenDownAt === null) {
      throw new RepostError("repost_not_taken_down", 409, "Repost ini belum diturunkan.");
    }
    if (repost.linksReleasedAt !== null) return;
    await tx
      .update(competitions)
      .set({ linksReleasedAt: now, linksReleasedByUserId: actor.userId, updatedAt: now })
      .where(and(eq(competitions.id, repost.id), isNull(competitions.linksReleasedAt)));
    await writeAuditRow(context, REPOST_MODERATION_AUDIT_EVENTS.linksReleased, {
      metadata: { decision: "release_links" },
    });
  });
};

// A takedown on a request is final. A takedown by staff can be undone at any time, and one by a
// take_down claim for a limited time.
export const isRestorable = (repost: RepostRow, now: Date): boolean => {
  if (repost.takenDownAt === null) return false;
  if (repost.takenDownKind === "staff") return true;
  return canStillUndoClaimTakedown(repost, now);
};

/**
 * Puts a repost that staff or a take_down claim took down back on air. It has no contacts until
 * someone adds them, and it is refused when another repost took one of its links in the meantime. A
 * takedown by a claim also gives up the claim columns it stamped, so the repost is unclaimed again
 * and its poster can edit it. The claim row keeps its status. The caller asks for the search update
 * after this returns.
 */
export const restoreRepost = async (
  actorUserId: string,
  competitionId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<SearchSync> => {
  await runModeration(actorUserId, competitionId, db, async (context) => {
    const { tx, repost } = context;
    if (!isRestorable(repost, now)) {
      throw new RepostError("repost_not_restorable", 409, "Repost ini tidak bisa dipulihkan.");
    }
    await assertRepostWorkspaceNotSuspended(tx, repost);
    await assertStoredRepostLinksFree(tx, repost, { isStaffWrite: true });
    const claimColumnsToClear = isTakenDownByClaim(repost)
      ? { claimedAt: null, claimedByUserId: null, organizerWebsiteTypedUrl: null }
      : {};
    const emptiesTypedWebsite =
      isTakenDownByClaim(repost) && repost.organizerWebsiteTypedUrl !== null;
    await tx
      .update(competitions)
      .set({
        takenDownAt: null,
        takenDownKind: null,
        takenDownReason: null,
        takenDownByUserId: null,
        linksReleasedAt: null,
        linksReleasedByUserId: null,
        ...claimColumnsToClear,
        updatedAt: now,
      })
      .where(and(eq(competitions.id, repost.id), isNotNull(competitions.takenDownAt)));
    await writeAuditRow(context, REPOST_MODERATION_AUDIT_EVENTS.restored, {
      metadata: {
        decision: "restore",
        ...(emptiesTypedWebsite ? { typedWebsiteEmptied: true } : {}),
      },
    });
  });
  return { competitionId, action: "upsert" };
};

type OpenRequestRow = {
  id: string;
  competitionId: string;
  title: string;
  institutionSlug: string;
  competitionSlug: string;
  channel: RepostRow["channel"];
  scope: "whole_listing" | "own_contact_only";
  requesterEmail: string | null;
  reason: string;
  createdAt: Date;
  contactId: string | null;
  contactName: string | null;
  contactRoleLabel: string | null;
};

const selectOpenRequests = (tx: TransactionClient): Promise<OpenRequestRow[]> =>
  tx
    .select({
      id: repostTakedownRequests.id,
      competitionId: competitions.id,
      title: competitions.title,
      institutionSlug: institutions.slug,
      competitionSlug: competitions.slug,
      channel: competitions.channel,
      scope: repostTakedownRequests.scope,
      requesterEmail: repostTakedownRequests.requesterEmail,
      reason: repostTakedownRequests.reason,
      createdAt: repostTakedownRequests.createdAt,
      contactId: competitionContacts.id,
      contactName: competitionContacts.name,
      contactRoleLabel: competitionContacts.roleLabel,
    })
    .from(repostTakedownRequests)
    .innerJoin(competitions, eq(competitions.id, repostTakedownRequests.competitionId))
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .leftJoin(competitionContacts, eq(competitionContacts.id, repostTakedownRequests.contactId))
    .where(eq(repostTakedownRequests.status, "open"))
    .orderBy(asc(repostTakedownRequests.createdAt), asc(repostTakedownRequests.id));

// The storage key stays on the server: staff open a file through its public address.
const loadGuidebookFiles = async (
  tx: TransactionClient,
  repost: RepostRow,
): Promise<Map<string, TakedownQueueGuidebookFile>> => {
  const rows = await tx
    .select({
      id: repostGuidebookFiles.id,
      fileName: repostGuidebookFiles.fileName,
      uploadedAt: repostGuidebookFiles.uploadedAt,
    })
    .from(repostGuidebookFiles)
    .where(eq(repostGuidebookFiles.competitionId, repost.id));
  const isOpenable = repost.status === "published" && repost.takenDownAt === null;
  return new Map(
    rows.map((file) => {
      const openPath = isOpenable ? `/api/v1/competitions/${repost.id}/guidebook/${file.id}` : null;
      return [file.id, { ...file, openPath }];
    }),
  );
};

const loadQueueGuidebooks = async (
  tx: TransactionClient,
  repost: RepostRow,
): Promise<TakedownQueueGuidebook[]> => {
  const guidebooks = await loadRepostGuidebooks(tx, repost.id);
  const filesById = await loadGuidebookFiles(tx, repost);
  return guidebooks.map(({ name, url, fileId }) => {
    const file = filesById.get(fileId ?? "") ?? null;
    return { name, url, file };
  });
};

/**
 * What staff may correct on a repost: its images, what each cabang holds, its guidebooks and its
 * stages.
 */
export const loadRepostContent = async (
  tx: TransactionClient,
  competitionId: string,
): Promise<TakedownQueueRepostContent> => {
  const repost = await readRepostRow(tx, competitionId);
  const { categoryIds, cabang } = await loadViewedRepostCabang(tx, repost);
  const categories = cabang.map((values, position) => ({
    id: categoryIds[position]!,
    title: values.title,
    description: values.description,
    registrationUrl: values.registrationUrl ?? null,
    registrationInstructions: values.registrationInstructions ?? null,
    prizes: values.prizes ?? [],
    locationCity: values.locationCity ?? null,
    feeWaveNames: values.feeWaves.map((wave) => wave.name ?? ""),
  }));
  const guidebooks = await loadQueueGuidebooks(tx, repost);
  const images = await listCompetitionImages(competitionId, tx);
  const stages = await loadRepostStages(tx, competitionId);
  return { images, categories, guidebooks, stages };
};

const contactOf = (row: OpenRequestRow): TakedownQueueContact | null => {
  if (row.scope !== "own_contact_only") return null;
  if (row.contactId === null || row.contactName === null) return null;
  return { id: row.contactId, name: row.contactName, roleLabel: row.contactRoleLabel };
};

const loadContactChoices = async (
  tx: TransactionClient,
  row: OpenRequestRow,
): Promise<TakedownQueueContact[]> => {
  if (row.scope !== "own_contact_only" || row.contactId !== null) return [];
  return tx
    .select({
      id: competitionContacts.id,
      name: competitionContacts.name,
      roleLabel: competitionContacts.roleLabel,
    })
    .from(competitionContacts)
    .where(eq(competitionContacts.competitionId, row.competitionId))
    .orderBy(asc(competitionContacts.sortOrder), asc(competitionContacts.id));
};

const toQueueRequest = async (
  tx: TransactionClient,
  row: OpenRequestRow,
): Promise<TakedownQueueRequest> => {
  const isContactRequest = row.scope === "own_contact_only";
  return {
    id: row.id,
    competitionId: row.competitionId,
    title: row.title,
    publicPath: `/competitions/${row.institutionSlug}/${row.competitionSlug}`,
    channel: row.channel,
    scope: row.scope,
    // The database check keeps the email of every open request, so the fallback never shows.
    requesterEmail: row.requesterEmail ?? "Email dihapus",
    reason: row.reason,
    createdAt: row.createdAt,
    contact: contactOf(row),
    contactChoices: await loadContactChoices(tx, row),
    repostContent: isContactRequest ? await loadRepostContent(tx, row.competitionId) : null,
  };
};

const selectTakenDownReposts = async (
  tx: TransactionClient,
  now: Date,
): Promise<TakedownQueueRepost[]> => {
  const rows = await tx
    .select({
      competitionId: competitions.id,
      title: competitions.title,
      channel: competitions.channel,
      takenDownKind: competitions.takenDownKind,
      takenDownAt: competitions.takenDownAt,
      takenDownByUserId: competitions.takenDownByUserId,
      claimedAt: competitions.claimedAt,
      claimedByUserId: competitions.claimedByUserId,
      linksReleasedAt: competitions.linksReleasedAt,
    })
    .from(competitions)
    .where(
      and(
        isNotNull(competitions.takenDownAt),
        isNull(competitions.deletedAt),
        isNotNull(competitions.takenDownKind),
      ),
    )
    .orderBy(desc(competitions.takenDownAt), desc(competitions.id));
  return rows.flatMap((row) =>
    row.takenDownAt === null || row.takenDownKind === null || row.channel === "hosted"
      ? []
      : [
          {
            competitionId: row.competitionId,
            title: row.title,
            channel: row.channel,
            takenDownAt: row.takenDownAt,
            takenDownKind: row.takenDownKind,
            linksReleasedAt: row.linksReleasedAt,
            takenDownByClaim: canStillUndoClaimTakedown(row, now),
          },
        ],
  );
};

export type TakedownQueueSection = keyof TakedownQueue;

export const isTakedownQueueSection = (value: unknown): value is TakedownQueueSection =>
  value === "requests" || value === "takenDown";

/**
 * One page of one list of the takedown queue, the other list left empty, and how many entries the
 * list holds. The reads per request run only for the page.
 */
export const listTakedownQueueSection = async (
  actorUserId: string,
  section: TakedownQueueSection,
  page: number,
  db: Database = getDb(),
  pageSize: number = QUEUE_PAGE_SIZE,
  now: Date = new Date(),
): Promise<{ queue: TakedownQueue; total: number }> =>
  db.transaction(async (tx) => {
    await resolvePlatformOpsActor(tx, actorUserId);
    if (section === "takenDown") {
      const takenDown = await selectTakenDownReposts(tx, now);
      const { entries, total } = sliceToQueuePage(takenDown, page, pageSize);
      return { queue: { requests: [], takenDown: entries }, total };
    }
    const { entries: rowsOnPage, total } = sliceToQueuePage(
      await selectOpenRequests(tx),
      page,
      pageSize,
    );
    const requests: TakedownQueueRequest[] = [];
    for (const row of rowsOnPage) requests.push(await toQueueRequest(tx, row));
    return { queue: { requests, takenDown: [] }, total };
  });

/** How many takedown requests wait on staff. */
export const countOpenTakedownRequests = async (
  actorUserId: string,
  db: Database = getDb(),
): Promise<number> =>
  db.transaction(async (tx) => {
    await resolvePlatformOpsActor(tx, actorUserId);
    const openRequests = await selectOpenRequests(tx);
    return openRequests.length;
  });

/** The open takedown requests, oldest first, and the reposts that are taken down, newest first. */
export const listTakedownQueue = async (
  actorUserId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<TakedownQueue> =>
  db.transaction(async (tx) => {
    await resolvePlatformOpsActor(tx, actorUserId);
    const openRows = await selectOpenRequests(tx);
    const requests: TakedownQueueRequest[] = [];
    for (const row of openRows) requests.push(await toQueueRequest(tx, row));
    return { requests, takenDown: await selectTakenDownReposts(tx, now) };
  });
