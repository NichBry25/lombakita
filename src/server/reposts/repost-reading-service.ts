import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-reading-service");

import type Anthropic from "@anthropic-ai/sdk";
import { selectImages } from "@/server/competitions/competition-image-service";
import { getDb, type Database } from "@/server/db/client";
import { withCabangDescriptionsCut } from "@/server/instagram-worker/instagram-cabang-description";
import { isBody } from "@/server/reposts/repost-body-readers";
import type { RepostInput, RepostRow } from "@/server/reposts/repost-fields";
import { findGuidebookFileKey } from "@/server/reposts/repost-guidebook-store";
import { withCloseOfLastWay } from "@/server/reposts/repost-last-way-close";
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
  readGuidebookText,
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
  notFilledInOf,
  readingLeftOutOf,
  stagesWithYearToCheckOf,
  type NotFilledIn,
  type StageWithYearToCheck,
} from "@/server/reposts/repost-reading-left-out";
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
  WORKER_READING_REQUEST_TIMEOUT_MS,
} from "@/server/reposts/repost-reading-model";
import {
  checkedReadingOfAnswer,
  type CheckedRepostReading,
  type ReadingCheck,
  type ReadingSource,
} from "@/server/reposts/repost-reading-checks";
import {
  calendarMonthInWib,
  cutToWholeCharacters,
  type CalendarMonth,
} from "@/server/reposts/repost-reading-proposal";
import { withRegistrationWays } from "@/server/reposts/repost-registration-way";
import {
  buildReadingParams,
  buildWorkerReadingParams,
  type ReadingBody,
  type ReadingDocument,
  type ReadingGuidebookFile,
  type ReadingInputs,
} from "@/server/reposts/repost-reading-request";
import {
  pricesOverOf,
  ranksNotInPrizes,
  type PricesOver,
} from "@/server/reposts/repost-reading-warnings";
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
  assertWorkspaceNotSuspendedForEditor,
  loadRepost,
} from "@/server/reposts/repost-store";
import { isR2Available } from "@/server/storage/r2.client";

// The reading route has 180 seconds, of which the last guidebook may take 30, the website page 10
// and the model request 60. A guidebook file whose turn comes after the first 40 is not read.
const GUIDEBOOK_READING_TIME_MS = 40_000;
const MAX_GUIDEBOOK_TEXT_CHARACTERS = 200_000;

// A guidebook file the reading sent no text of. The position counts over the files of the request.
export type UnreadGuidebook = { position: number; title: string };

export type RepostReadingResult = {
  proposal: RepostInput;
  checks: ReadingCheck[];
  // Stages, prices and places the source gives and the proposal cannot hold.
  notFilledIn: NotFilledIn[];
  // Stages of the proposal, filled in, whose year the source does not print and staff are to check.
  stagesWithYearToCheck: StageWithYearToCheck[];
  // Cabang of the proposal whose prices have all ended while registration is open.
  pricesOver: PricesOver[];
  // Ranks the caption names and no prize row of the proposal holds.
  ranksNotInPrizes: string[];
  imageCutOff: boolean;
  imagesSent: number;
  // Stored positions of the images that were not sent.
  leftOutImagePositions: number[];
  documentRead: boolean;
  unreadGuidebooks: UnreadGuidebook[];
  websiteRead: boolean;
  websiteSkipReason: WebsiteSkipReason | null;
  // People register on the read post and the request gave no address of it.
  sourcePostNeeded: boolean;
};

const NO_IMAGES: ReadingImages = { blocks: [], leftOutPositions: [] };

const readStoredImages = async (db: Database, competitionId: string): Promise<ReadingImages> => {
  const rows = await selectImages(db, competitionId);
  if (rows.length === 0) return NO_IMAGES;
  if (!isR2Available()) throw readingUnavailableError();
  return readReadingImages(rows.map((row) => ({ position: row.position, r2Key: row.r2Key })));
};

type GuidebookToRead = { fileId: string; key: string; name: string };

export type ReadingSources = {
  caption: string;
  documentKey: string | null;
  guidebooks: GuidebookToRead[];
  websiteUrl: string | null;
};

export type ReadingMaterial = {
  documents: ReadingDocument[];
  unreadGuidebooks: UnreadGuidebook[];
  website: WebsiteReading;
  images: ReadingImages;
};

const readPlainDocument = async (
  documentKey: string | null,
  userId: string,
): Promise<ReadingDocument[]> => {
  if (documentKey === null) return [];
  const text = await readReadingDocumentText(documentKey, userId);
  return text === "" ? [] : [{ guidebookName: null, text }];
};

// A guidebook that was not read stands in the request without text and counts as no document.
const readDocumentsOf = (documents: ReadingDocument[]): ReadingDocument[] =>
  documents.filter((document) => document.text !== "");

const cutToEqualShares = (guidebooks: ReadingDocument[]): ReadingDocument[] => {
  const share = Math.floor(MAX_GUIDEBOOK_TEXT_CHARACTERS / readDocumentsOf(guidebooks).length);
  return guidebooks.map((guidebook) => ({
    ...guidebook,
    text: cutToWholeCharacters(guidebook.text, share),
  }));
};

// One file is fetched and read at a time, because the PDF reader takes one file of an account at
// once.
const readGuidebooks = async (
  guidebooks: GuidebookToRead[],
  userId: string,
): Promise<Pick<ReadingMaterial, "documents" | "unreadGuidebooks">> => {
  const deadline = Date.now() + GUIDEBOOK_READING_TIME_MS;
  const documents: ReadingDocument[] = [];
  const unreadGuidebooks: UnreadGuidebook[] = [];
  for (const [position, { key, name }] of guidebooks.entries()) {
    const isTimeLeft = Date.now() < deadline;
    const text = isTimeLeft ? await readGuidebookText(key, userId) : "";
    if (text === "") unreadGuidebooks.push({ position, title: name });
    documents.push({ guidebookName: name, text });
  }
  return { documents: cutToEqualShares(documents), unreadGuidebooks };
};

/**
 * Reads everything one reading hands to the model: the document or the guidebook files, the website
 * page and the stored poster images of the competition. It refuses a reading that holds nothing to
 * read.
 */
export const gatherReadingMaterial = async (
  sources: ReadingSources,
  competitionId: string,
  userId: string,
  db: Database,
  progress: ReadingProgress,
): Promise<ReadingMaterial> => {
  const { caption, documentKey, guidebooks, websiteUrl } = sources;
  const plainDocuments = await readPlainDocument(documentKey, userId);
  const { documents: guidebookDocuments, unreadGuidebooks } = await readGuidebooks(
    guidebooks,
    userId,
  );
  const documents = [...plainDocuments, ...guidebookDocuments];
  const website = await readWebsitePage(websiteUrl);
  progress.websiteRead = website.websiteRead;
  const images = await readStoredImages(db, competitionId);
  if (
    caption === "" &&
    readDocumentsOf(documents).length === 0 &&
    website.text === "" &&
    images.blocks.length === 0
  ) {
    throw nothingToReadError();
  }
  return { documents, unreadGuidebooks, website, images };
};

/** The sources one reading hands to the model, in the order the model names them. */
export const sentSourcesOf = (caption: string, material: ReadingMaterial): ReadingSource[] => {
  const sources: ReadingSource[] = [];
  if (material.images.blocks.length > 0) sources.push("poster");
  if (caption !== "") sources.push("caption");
  if (readDocumentsOf(material.documents).length > 0) sources.push("document");
  if (material.website.text !== "") sources.push("website");
  return sources;
};

/** What the one model request of a reading is built from. */
export const readingInputsOf = (caption: string, material: ReadingMaterial): ReadingInputs => ({
  caption,
  documents: material.documents,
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
  guidebooks: GuidebookToRead[];
  websiteUrl: string | null;
  sourcePostUrl: string | null;
  db: Database;
  now: Date;
  usage: ReadingUsage;
  progress: ReadingProgress;
};

const runReading = async (run: ReadingRun): Promise<RepostReadingResult> => {
  const { actor, repost, caption, documentKey, guidebooks, websiteUrl } = run;
  const { db, now, usage, progress } = run;
  assertRepostNotTakenDown(repost);
  if (!isRepostReadingConfigured()) throw readingUnavailableError();
  const editor = editorOfReadingActor(actor);
  // DEC-0326: a platform_ops reading touches no counter, so it also runs while Redis is down.
  if (editor.role !== STAFF_EDITOR_ROLE) await assertReadingWithinBounds(editor.userId);

  const material = await gatherReadingMaterial(
    { caption, documentKey, guidebooks, websiteUrl },
    repost.id,
    editor.userId,
    db,
    progress,
  );
  const { website, images } = material;

  const documentsSent = readDocumentsOf(material.documents).length;
  if (actor.kind === "staff") {
    const websitesSent = website.websiteRead ? 1 : 0;
    const counts = { imagesSent: images.blocks.length, documentsSent, websitesSent };
    await writeStaffReadingAudit(actor.userId, repost, counts, db);
    await alertOnManyStaffReadings(actor.userId, db, now);
  }

  const params = buildReadingParams(readingInputsOf(caption, material));
  const parsedAnswer = await askReader(params, usage);
  const yearReference = calendarMonthInWib(now);
  const storable = withCabangDescriptionsCut(withStorableTexts(parsedAnswer));
  const answer = withCloseOfLastWay(storable, yearReference);
  const guidebookFileIds = guidebooks.map((guidebook) => guidebook.fileId);
  const sentSources = sentSourcesOf(caption, material);
  const checked = checkedReadingOfAnswer(
    answer,
    sentSources,
    yearReference,
    websiteUrl,
    guidebookFileIds,
  );
  const registration = { sourcePostUrl: run.sourcePostUrl, yearReference };
  const { reading, sourcePostNeeded } = withRegistrationWays(checked, answer, registration);
  const leftOut = readingLeftOutOf(answer, yearReference, checked);
  const categories = reading.proposal.categories ?? [];
  return {
    proposal: reading.proposal,
    checks: reading.checks,
    notFilledIn: notFilledInOf(leftOut, categories),
    stagesWithYearToCheck: stagesWithYearToCheckOf(leftOut),
    pricesOver: pricesOverOf(categories, now),
    ranksNotInPrizes: ranksNotInPrizes(caption, categories),
    imageCutOff: reading.imageCutOff,
    imagesSent: images.blocks.length,
    leftOutImagePositions: images.leftOutPositions,
    documentRead: documentsSent > 0,
    unreadGuidebooks: material.unreadGuidebooks,
    websiteRead: website.websiteRead,
    websiteSkipReason: website.websiteSkipReason,
    sourcePostNeeded,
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

// Looks every file up in this repost before any of them is read.
const loadGuidebooks = async (
  db: Database,
  competitionId: string,
  guidebookFiles: ReadingGuidebookFile[],
): Promise<GuidebookToRead[]> => {
  const guidebooks: GuidebookToRead[] = [];
  for (const { fileId, name } of guidebookFiles) {
    const key = await loadGuidebookKey(db, competitionId, fileId);
    guidebooks.push({ fileId, key, name });
  }
  return guidebooks;
};

/**
 * Reads the caption, the stored poster images and the optional files of a repost the caller may
 * edit, and returns the proposal for the form. The files are one uploaded document or the saved
 * guidebook files of the repost. It writes nothing to the repost and keeps neither the caption nor
 * the document: the document is deleted once the reading ends, whatever its outcome. A saved
 * guidebook file is read and stays.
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
  // Before the edit check, so another channel reads as not found whatever the account's edit right.
  await assertActorFamilyMayReadRepost(actor, repost, db);
  await assertEditorMayEditRepost(db, editorOfReadingActor(actor), repost);
  const guidebooks = await loadGuidebooks(db, competitionId, body.guidebookFiles);

  try {
    if (actor.kind === "poster") await assertWorkspaceNotSuspendedForEditor(db, repost);
    const usage: ReadingUsage = { inputTokens: null, outputTokens: null };
    const progress: ReadingProgress = { websiteRead: false };
    return await runReadingAndLogIt({
      actor,
      repost,
      caption: body.caption,
      documentKey,
      guidebooks,
      websiteUrl: body.websiteUrl,
      sourcePostUrl: body.sourcePostUrl,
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

// A NUL, and half of a character that takes two, which no database stores.
const UNSTORABLE_CHARACTERS = /[\u0000\p{Surrogate}]/gu;

const spaceForUnstorable = (_key: string, value: unknown): unknown =>
  typeof value === "string" ? value.replace(UNSTORABLE_CHARACTERS, " ") : value;

/** The answer with a space in every text for each character no database stores. */
export const withStorableTexts = (answer: unknown): unknown => {
  if (!isBody(answer)) return answer;
  return JSON.parse(JSON.stringify(answer), spaceForUnstorable) as unknown;
};

const readPromoPost = async (
  input: PromoPostReadingInput,
  yearReference: CalendarMonth,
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
    documents: [],
    websiteText: "",
    imageBlocks,
  });
  const sending = sendReadingRequest(params, WORKER_READING_REQUEST_TIMEOUT_MS);
  const message = await sending.catch((error: unknown) => {
    throw toReadingFailure(error);
  });
  usage.inputTokens = message.usage.input_tokens;
  usage.outputTokens = message.usage.output_tokens;
  const parsedAnswer = readAnswerJson(message);
  const storable = withCabangDescriptionsCut(withStorableTexts(parsedAnswer));
  const answer = withCloseOfLastWay(storable, yearReference);

  const material: ReadingMaterial = {
    documents: [],
    unreadGuidebooks: [],
    website: NO_WEBSITE_PAGE,
    images: { blocks: imageBlocks, leftOutPositions: [] },
  };
  const sentSources = sentSourcesOf(caption, material);
  const reading = checkedReadingOfAnswer(answer, sentSources, yearReference);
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
 * one worker log line keyed by the post id, whether it answered or was refused. A date without a
 * year is completed against `yearReference`.
 */
export const readPromoPostInMemory = async (
  input: PromoPostReadingInput,
  yearReference: CalendarMonth,
): Promise<PromoPostReading> => {
  const startedAt = Date.now();
  const usage: ReadingUsage = { inputTokens: null, outputTokens: null };
  const progress = { posterSent: false };
  try {
    const result = await readPromoPost(input, yearReference, usage, progress);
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
