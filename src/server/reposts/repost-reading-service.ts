import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-reading-service");

import { selectImages } from "@/server/competitions/competition-image-service";
import { getDb, type Database } from "@/server/db/client";
import type { RepostInput, RepostRow } from "@/server/reposts/repost-fields";
import {
  assertActorFamilyMayReadRepost,
  editorOfReadingActor,
  type RepostReadingActor,
} from "@/server/reposts/repost-reading-access";
import { assertReadingWithinBounds } from "@/server/reposts/repost-reading-bounds";
import {
  assertReadingDocumentKeyBelongsToRepost,
  deleteReadingDocument,
  readReadingDocumentText,
} from "@/server/reposts/repost-reading-document";
import { nothingToReadError, readingUnavailableError } from "@/server/reposts/repost-reading-error";
import { readReadingImages, type ReadingImages } from "@/server/reposts/repost-reading-images";
import {
  logReading,
  outcomeOfReading,
  serviceFailureOf,
  type ReadingProgress,
  type ReadingUsage,
} from "@/server/reposts/repost-reading-log";
import {
  isRepostReadingConfigured,
  readAnswerJson,
  sendReadingRequest,
  toReadingFailure,
} from "@/server/reposts/repost-reading-model";
import { buildProposal, calendarMonthInWib } from "@/server/reposts/repost-reading-proposal";
import { buildReadingParams, type ReadingBody } from "@/server/reposts/repost-reading-request";
import { readWebsitePage, type WebsiteSkipReason } from "@/server/reposts/repost-reading-website";
import {
  assertRepostNotTakenDown,
  REPOST_AUDIT_EVENTS,
  runStaffRepostMutation,
  STAFF_EDITOR_ROLE,
  writeAuditRow,
} from "@/server/reposts/repost-staff-mutation";
import { assertEditorMayEditRepost, loadRepost } from "@/server/reposts/repost-store";
import { isR2Available } from "@/server/storage/r2.client";

export type RepostReadingResult = {
  proposal: RepostInput;
  imagesSent: number;
  // Stored positions of the images that were not sent.
  leftOutImagePositions: number[];
  documentRead: boolean;
  websiteRead: boolean;
  websiteSkipReason: WebsiteSkipReason | null;
};

const NO_IMAGES: ReadingImages = { blocks: [], leftOutPositions: [] };

const readStoredImages = async (db: Database, competitionId: string): Promise<ReadingImages> => {
  const rows = await selectImages(db, competitionId);
  if (rows.length === 0) return NO_IMAGES;
  if (!isR2Available()) throw readingUnavailableError();
  return readReadingImages(rows.map((row) => ({ position: row.position, r2Key: row.r2Key })));
};

const writeStaffReadingAudit = (
  userId: string,
  repost: RepostRow,
  counts: { imagesSent: number; documentsSent: number; websitesSent: number },
  db: Database,
): Promise<void> =>
  runStaffRepostMutation(userId, repost.id, db, (context) =>
    writeAuditRow(context, REPOST_AUDIT_EVENTS.readByReader, { metadata: counts }),
  );

type ReadingRun = {
  actor: RepostReadingActor;
  repost: RepostRow;
  caption: string;
  documentKey: string | null;
  websiteUrl: string | null;
  db: Database;
  now: Date;
  usage: ReadingUsage;
  progress: ReadingProgress;
};

const runReading = async (run: ReadingRun): Promise<RepostReadingResult> => {
  const { actor, repost, caption, documentKey, websiteUrl, db, now, usage, progress } = run;
  await assertActorFamilyMayReadRepost(actor, repost, db);
  assertRepostNotTakenDown(repost);
  if (!isRepostReadingConfigured()) throw readingUnavailableError();
  const editor = editorOfReadingActor(actor);
  // Deliberate: a platform_ops reading touches no counter, so it also runs while Redis is down.
  if (editor.role !== STAFF_EDITOR_ROLE) await assertReadingWithinBounds(editor.userId);

  const documentText = documentKey === null ? "" : await readReadingDocumentText(documentKey);
  const website = await readWebsitePage(websiteUrl);
  progress.websiteRead = website.websiteRead;
  const images = await readStoredImages(db, repost.id);
  if (caption === "" && documentText === "" && website.text === "" && images.blocks.length === 0) {
    throw nothingToReadError();
  }

  const documentsSent = documentText === "" ? 0 : 1;
  if (actor.kind === "staff") {
    const websitesSent = website.websiteRead ? 1 : 0;
    const counts = { imagesSent: images.blocks.length, documentsSent, websitesSent };
    await writeStaffReadingAudit(actor.userId, repost, counts, db);
  }

  const params = buildReadingParams({
    caption,
    documentText,
    websiteText: website.text,
    imageBlocks: images.blocks,
  });
  const message = await sendReadingRequest(params).catch((error: unknown) => {
    throw toReadingFailure(error);
  });
  usage.inputTokens = message.usage.input_tokens;
  usage.outputTokens = message.usage.output_tokens;

  const proposal = buildProposal(readAnswerJson(message), calendarMonthInWib(now));
  return {
    proposal,
    imagesSent: images.blocks.length,
    leftOutImagePositions: images.leftOutPositions,
    documentRead: documentsSent === 1,
    websiteRead: website.websiteRead,
    websiteSkipReason: website.websiteSkipReason,
  };
};

const runReadingAndLogIt = async (run: ReadingRun): Promise<RepostReadingResult> => {
  const startedAt = Date.now();
  const logEntry = {
    competitionId: run.repost.id,
    userId: editorOfReadingActor(run.actor).userId,
    usage: run.usage,
    startedAt,
  };
  try {
    const result = await runReading(run);
    logReading({ ...logEntry, websiteRead: run.progress.websiteRead, outcome: "ok" });
    return result;
  } catch (error) {
    logReading({
      ...logEntry,
      ...serviceFailureOf(error),
      websiteRead: run.progress.websiteRead,
      outcome: outcomeOfReading(error),
    });
    throw error;
  }
};

/**
 * Reads the caption, the stored poster images and the optional document of a repost the caller may
 * edit, and returns the proposal for the form. It writes nothing to the repost and keeps neither the
 * caption nor the document: the document is deleted once the reading ends, whatever its outcome.
 */
export const readRepostForProposal = async (
  actor: RepostReadingActor,
  competitionId: string,
  body: ReadingBody,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<RepostReadingResult> => {
  const documentKey =
    body.documentKey === null
      ? null
      : assertReadingDocumentKeyBelongsToRepost(competitionId, body.documentKey);
  const repost = await loadRepost(db, competitionId);
  await assertEditorMayEditRepost(db, editorOfReadingActor(actor), repost);

  try {
    const usage: ReadingUsage = { inputTokens: null, outputTokens: null };
    const progress: ReadingProgress = { websiteRead: false };
    return await runReadingAndLogIt({
      actor,
      repost,
      caption: body.caption,
      documentKey,
      websiteUrl: body.websiteUrl,
      db,
      now,
      usage,
      progress,
    });
  } finally {
    if (documentKey !== null) await deleteReadingDocument(competitionId, documentKey);
  }
};
