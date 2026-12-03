import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-reading-service");

import { getDb, type Database } from "@/server/db/client";
import type { RepostEditor } from "@/server/reposts/repost-access";
import type { RepostInput, RepostRow } from "@/server/reposts/repost-fields";
import { selectImages, type RepostImageActor } from "@/server/reposts/repost-image-service";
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
import {
  assertRepostNotTakenDown,
  REPOST_AUDIT_EVENTS,
  runStaffRepostMutation,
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
};

const STAFF_EDITOR_ROLE = "platform_ops";

const editorOf = (actor: RepostImageActor): RepostEditor =>
  actor.kind === "staff" ? { userId: actor.userId, role: STAFF_EDITOR_ROLE } : actor.editor;

const NO_IMAGES: ReadingImages = { blocks: [], sentPositions: [], leftOutPositions: [] };

const readStoredImages = async (db: Database, competitionId: string): Promise<ReadingImages> => {
  const rows = await selectImages(db, competitionId);
  if (rows.length === 0) return NO_IMAGES;
  if (!isR2Available()) throw readingUnavailableError();
  return readReadingImages(rows.map((row) => ({ position: row.position, r2Key: row.r2Key })));
};

const writeStaffReadingAudit = (
  userId: string,
  repost: RepostRow,
  counts: { imagesSent: number; documentsSent: number },
  db: Database,
): Promise<void> =>
  runStaffRepostMutation(userId, repost.id, db, (context) =>
    writeAuditRow(context, REPOST_AUDIT_EVENTS.readByReader, { metadata: counts }),
  );

type ReadingRun = {
  actor: RepostImageActor;
  repost: RepostRow;
  caption: string;
  documentKey: string | null;
  db: Database;
  now: Date;
  usage: ReadingUsage;
};

const runReading = async (run: ReadingRun): Promise<RepostReadingResult> => {
  const { actor, repost, caption, documentKey, db, now, usage } = run;
  if (!isRepostReadingConfigured()) throw readingUnavailableError();
  await assertReadingWithinBounds(editorOf(actor).userId);

  const documentText = documentKey === null ? "" : await readReadingDocumentText(documentKey);
  const images = await readStoredImages(db, repost.id);
  if (caption === "" && documentText === "" && images.blocks.length === 0) {
    throw nothingToReadError();
  }

  const documentsSent = documentText === "" ? 0 : 1;
  if (actor.kind === "staff") {
    const counts = { imagesSent: images.blocks.length, documentsSent };
    await writeStaffReadingAudit(actor.userId, repost, counts, db);
  }

  const params = buildReadingParams({ caption, documentText, imageBlocks: images.blocks });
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
  };
};

const runReadingAndLogIt = async (run: ReadingRun): Promise<RepostReadingResult> => {
  const startedAt = Date.now();
  const logEntry = {
    competitionId: run.repost.id,
    userId: editorOf(run.actor).userId,
    usage: run.usage,
    startedAt,
  };
  try {
    const result = await runReading(run);
    logReading({ ...logEntry, outcome: "ok" });
    return result;
  } catch (error) {
    logReading({ ...logEntry, outcome: outcomeOfReading(error) });
    throw error;
  }
};

/**
 * Reads the caption, the stored poster images and the optional document of a repost the caller may
 * edit, and returns the proposal for the form. It writes nothing to the repost and keeps neither the
 * caption nor the document: the document is deleted once the reading ends, whatever its outcome.
 */
export const readRepostForProposal = async (
  actor: RepostImageActor,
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
  await assertEditorMayEditRepost(db, editorOf(actor), repost);
  assertRepostNotTakenDown(repost);

  try {
    const usage: ReadingUsage = { inputTokens: null, outputTokens: null };
    return await runReadingAndLogIt({
      actor,
      repost,
      caption: body.caption,
      documentKey,
      db,
      now,
      usage,
    });
  } finally {
    if (documentKey !== null) await deleteReadingDocument(competitionId, documentKey);
  }
};
