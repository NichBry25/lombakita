import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-reading-service");

import type Anthropic from "@anthropic-ai/sdk";
import { selectImages } from "@/server/competitions/competition-image-service";
import { getDb, type Database } from "@/server/db/client";
import { withCabangDescriptionsCut } from "@/server/instagram-worker/instagram-cabang-description";
import type { RepostInput, RepostRow } from "@/server/reposts/repost-fields";
import { findGuidebookFileKey } from "@/server/reposts/repost-guidebook-store";
import {
  assertActorFamilyMayReadRepost,
  editorOfReadingActor,
  type RepostReadingActor,
} from "@/server/reposts/repost-reading-access";
import { alertOnManyStaffReadings } from "@/server/reposts/repost-reading-alert";
import { assertReadingWithinBounds } from "@/server/reposts/repost-reading-bounds";
import {
  assertReadingDocumentKeyBelongsToCompetition,
  deleteReadingDocument,
  readReadingDocumentText,
} from "@/server/reposts/repost-reading-document";
import {
  guidebookFileNotFoundError,
  nothingToReadError,
  readingUnavailableError,
} from "@/server/reposts/repost-reading-error";
import {
  imageBlocksWithinCaps,
  readReadingImages,
  type ReadingImages,
} from "@/server/reposts/repost-reading-images";
import {
  logReading,
  logWorkerReading,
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
import {
  checkedReadingOfAnswer,
  type CheckedRepostReading,
  type ReadingCheck,
  type ReadingSource,
} from "@/server/reposts/repost-reading-checks";
import { calendarMonthInWib } from "@/server/reposts/repost-reading-proposal";
import {
  buildReadingParams,
  buildWorkerReadingParams,
  type ReadingBody,
  type ReadingInputs,
} from "@/server/reposts/repost-reading-request";
import {
  readWebsitePage,
  type WebsiteReading,
  type WebsiteSkipReason,
} from "@/server/reposts/repost-reading-website";
import {
  assertRepostNotTakenDown,
  REPOST_AUDIT_EVENTS,
  runStaffRepostMutation,
  STAFF_EDITOR_ROLE,
  writeAuditRow,
} from "@/server/reposts/repost-staff-mutation";
import {
  assertEditorMayEditRepost,
  assertRepostIsUnclaimedStaffRepost,
  loadRepost,
} from "@/server/reposts/repost-store";
import { isR2Available } from "@/server/storage/r2.client";

export type RepostReadingResult = {
  proposal: RepostInput;
  checks: ReadingCheck[];
  imageCutOff: boolean;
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

export type ReadingSources = {
  caption: string;
  documentKey: string | null;
  websiteUrl: string | null;
};

export type ReadingMaterial = {
  documentText: string;
  website: WebsiteReading;
  images: ReadingImages;
};

/**
 * Reads everything one reading hands to the model: the document, the website page and the stored
 * poster images of the competition. It refuses a reading that holds nothing to read.
 */
export const gatherReadingMaterial = async (
  sources: ReadingSources,
  competitionId: string,
  userId: string,
  db: Database,
  progress: ReadingProgress,
): Promise<ReadingMaterial> => {
  const { caption, documentKey, websiteUrl } = sources;
  const documentText =
    documentKey === null ? "" : await readReadingDocumentText(documentKey, userId);
  const website = await readWebsitePage(websiteUrl);
  progress.websiteRead = website.websiteRead;
  const images = await readStoredImages(db, competitionId);
  if (caption === "" && documentText === "" && website.text === "" && images.blocks.length === 0) {
    throw nothingToReadError();
  }
  return { documentText, website, images };
};

/** The sources one reading hands to the model, in the order the model names them. */
export const sentSourcesOf = (caption: string, material: ReadingMaterial): ReadingSource[] => {
  const sources: ReadingSource[] = [];
  if (material.images.blocks.length > 0) sources.push("poster");
  if (caption !== "") sources.push("caption");
  if (material.documentText !== "") sources.push("document");
  if (material.website.text !== "") sources.push("website");
  return sources;
};

/** What the one model request of a reading is built from. */
export const readingInputsOf = (caption: string, material: ReadingMaterial): ReadingInputs => ({
  caption,
  documentText: material.documentText,
  websiteText: material.website.text,
  imageBlocks: material.images.blocks,
});

/** Sends the one model request and returns the model's answer as parsed JSON. */
export const askReader = async (
  params: Anthropic.MessageCreateParamsNonStreaming,
  usage: ReadingUsage,
): Promise<unknown> => {
  const message = await sendReadingRequest(params).catch((error: unknown) => {
    throw toReadingFailure(error);
  });
  usage.inputTokens = message.usage.input_tokens;
  usage.outputTokens = message.usage.output_tokens;
  return readAnswerJson(message);
};

type ReadingLogTarget = {
  competitionId: string;
  userId: string;
  usage: ReadingUsage;
  progress: ReadingProgress;
};

/** Runs one reading and leaves its one log line, whether it answered or was refused. */
export const runAndLogReading = async <Result>(
  target: ReadingLogTarget,
  reading: () => Promise<Result>,
): Promise<Result> => {
  const startedAt = Date.now();
  const logEntry = {
    competitionId: target.competitionId,
    userId: target.userId,
    usage: target.usage,
    startedAt,
  };
  try {
    const result = await reading();
    logReading({ ...logEntry, websiteRead: target.progress.websiteRead, outcome: "ok" });
    return result;
  } catch (error) {
    logReading({
      ...logEntry,
      ...serviceFailureOf(error),
      websiteRead: target.progress.websiteRead,
      outcome: outcomeOfReading(error),
    });
    throw error;
  }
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
  guidebookKey: string | null;
  websiteUrl: string | null;
  db: Database;
  now: Date;
  usage: ReadingUsage;
  progress: ReadingProgress;
};

const runReading = async (run: ReadingRun): Promise<RepostReadingResult> => {
  const { actor, repost, caption, documentKey, guidebookKey, websiteUrl } = run;
  const { db, now, usage, progress } = run;
  await assertActorFamilyMayReadRepost(actor, repost, db);
  assertRepostNotTakenDown(repost);
  if (!isRepostReadingConfigured()) throw readingUnavailableError();
  const editor = editorOfReadingActor(actor);
  // DEC-0326: a platform_ops reading touches no counter, so it also runs while Redis is down.
  if (editor.role !== STAFF_EDITOR_ROLE) await assertReadingWithinBounds(editor.userId);

  const material = await gatherReadingMaterial(
    { caption, documentKey: documentKey ?? guidebookKey, websiteUrl },
    repost.id,
    editor.userId,
    db,
    progress,
  );
  const { website, images } = material;

  const documentsSent = material.documentText === "" ? 0 : 1;
  if (actor.kind === "staff") {
    const websitesSent = website.websiteRead ? 1 : 0;
    const counts = { imagesSent: images.blocks.length, documentsSent, websitesSent };
    await writeStaffReadingAudit(actor.userId, repost, counts, db);
    await alertOnManyStaffReadings(actor.userId, db, now);
  }

  const params = buildReadingParams(readingInputsOf(caption, material));
  const parsedAnswer = await askReader(params, usage);
  const answer = withCabangDescriptionsCut(parsedAnswer);
  const sentSources = sentSourcesOf(caption, material);
  const today = calendarMonthInWib(now);
  const reading = checkedReadingOfAnswer(answer, sentSources, today, websiteUrl);
  return {
    proposal: reading.proposal,
    checks: reading.checks,
    imageCutOff: reading.imageCutOff,
    imagesSent: images.blocks.length,
    leftOutImagePositions: images.leftOutPositions,
    documentRead: documentsSent === 1,
    websiteRead: website.websiteRead,
    websiteSkipReason: website.websiteSkipReason,
  };
};

const runReadingAndLogIt = (run: ReadingRun): Promise<RepostReadingResult> =>
  runAndLogReading(
    {
      competitionId: run.repost.id,
      userId: editorOfReadingActor(run.actor).userId,
      usage: run.usage,
      progress: run.progress,
    },
    () => runReading(run),
  );

const loadGuidebookKey = async (
  db: Database,
  competitionId: string,
  fileId: string,
): Promise<string> => {
  const guidebookKey = await findGuidebookFileKey(db, competitionId, fileId);
  if (guidebookKey === null) throw guidebookFileNotFoundError();
  return guidebookKey;
};

/**
 * Reads the caption, the stored poster images and an optional file of a repost the caller may edit,
 * and returns the proposal for the form. The file is an uploaded document or a saved guidebook file.
 * It writes nothing to the repost and keeps neither the caption nor the document: the document is
 * deleted once the reading ends, whatever its outcome. A saved guidebook file is read and stays.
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
      : assertReadingDocumentKeyBelongsToCompetition(competitionId, body.documentKey);
  const repost = await loadRepost(db, competitionId);
  if (actor.kind === "staff") assertRepostIsUnclaimedStaffRepost(repost);
  await assertEditorMayEditRepost(db, editorOfReadingActor(actor), repost);
  const guidebookKey =
    body.guidebookFileId === null
      ? null
      : await loadGuidebookKey(db, competitionId, body.guidebookFileId);

  try {
    const usage: ReadingUsage = { inputTokens: null, outputTokens: null };
    const progress: ReadingProgress = { websiteRead: false };
    return await runReadingAndLogIt({
      actor,
      repost,
      caption: body.caption,
      documentKey,
      guidebookKey,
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

export type PromoPostReadingInput = {
  postId: string;
  account: string;
  caption: string;
  imageBytes: Uint8Array[];
  // Counts the one request against the day's ceiling and returns false at the ceiling.
  reserveCall: () => Promise<boolean>;
};

export type PromoPostReading = {
  answer: unknown;
  reading: CheckedRepostReading;
  // The sources the request carried, which the reading's checks were judged against.
  sentSources: ReadingSource[];
  posterSent: boolean;
  // The indexes of imageBytes whose blocks were sent, in order.
  sentImageIndexes: number[];
};

/** Thrown before the request is sent when reserveCall refuses: the day's ceiling is reached. */
export class ReadingCapReached extends Error {
  constructor() {
    super("reading_cap_reached");
    this.name = "ReadingCapReached";
  }
}

const NO_WEBSITE_PAGE: WebsiteReading = { text: "", websiteRead: false, websiteSkipReason: null };

const readPromoPost = async (
  input: PromoPostReadingInput,
  now: Date,
  usage: ReadingUsage,
  progress: { posterSent: boolean },
): Promise<PromoPostReading> => {
  const { caption } = input;
  if (!isRepostReadingConfigured()) throw readingUnavailableError();
  const capped = await imageBlocksWithinCaps(input.imageBytes, async (bytes) => bytes);
  const imageBlocks = capped.blocks;
  progress.posterSent = imageBlocks.length > 0;
  if (caption === "" && !progress.posterSent) throw nothingToReadError();
  if (!(await input.reserveCall())) throw new ReadingCapReached();

  const params = buildWorkerReadingParams({
    caption,
    documentText: "",
    websiteText: "",
    imageBlocks,
  });
  const message = await sendReadingRequest(params).catch((error: unknown) => {
    throw toReadingFailure(error);
  });
  usage.inputTokens = message.usage.input_tokens;
  usage.outputTokens = message.usage.output_tokens;
  const parsedAnswer = readAnswerJson(message);
  const answer = withCabangDescriptionsCut(parsedAnswer);

  const material: ReadingMaterial = {
    documentText: "",
    website: NO_WEBSITE_PAGE,
    images: { blocks: imageBlocks, leftOutPositions: [] },
  };
  const sentSources = sentSourcesOf(caption, material);
  const reading = checkedReadingOfAnswer(answer, sentSources, calendarMonthInWib(now));
  return {
    answer,
    reading,
    sentSources,
    posterSent: progress.posterSent,
    sentImageIndexes: capped.sentIndexes,
  };
};

/**
 * Reads a caption and the images of a post held in memory in one request and returns the checked
 * proposal. It stores nothing, counts nothing against the reading bounds of a person, and leaves
 * one worker log line keyed by the post id, whether it answered or was refused.
 */
export const readPromoPostInMemory = async (
  input: PromoPostReadingInput,
  now: Date = new Date(),
): Promise<PromoPostReading> => {
  const startedAt = Date.now();
  const usage: ReadingUsage = { inputTokens: null, outputTokens: null };
  const progress = { posterSent: false };
  try {
    const result = await readPromoPost(input, now, usage, progress);
    logWorkerReading({
      postId: input.postId,
      account: input.account,
      usage,
      posterSent: progress.posterSent,
      startedAt,
      outcome: "ok",
    });
    return result;
  } catch (error) {
    logWorkerReading({
      ...serviceFailureOf(error),
      postId: input.postId,
      account: input.account,
      usage,
      posterSent: progress.posterSent,
      startedAt,
      outcome: outcomeOfReading(error),
    });
    throw error;
  }
};
