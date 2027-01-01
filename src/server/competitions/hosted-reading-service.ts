import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/hosted-reading-service");

import type { AppRole } from "@/lib/access/roles";
import { assertHostMayEditHostedCompetition } from "@/server/competitions/competition-access";
import { applyHostedReadingChecks } from "@/server/competitions/hosted-reading-checks";
import {
  buildHostedProposal,
  type HostedProposal,
} from "@/server/competitions/hosted-reading-proposal";
import { buildHostedReadingParams } from "@/server/competitions/hosted-reading-request";
import { getDb, type Database } from "@/server/db/client";
import { assertNoPendingHostCheck } from "@/server/host-trust/host-check-drafts";
import { assertReadingWithinBounds } from "@/server/reposts/repost-reading-bounds";
import {
  assertReadingDocumentKeyBelongsToCompetition,
  deleteReadingDocument,
  presignReadingDocumentUpload,
  type ReadingDocumentUploadGrant,
} from "@/server/reposts/repost-reading-document";
import { readingUnavailableError } from "@/server/reposts/repost-reading-error";
import type { ReadingProgress, ReadingUsage } from "@/server/reposts/repost-reading-log";
import { isRepostReadingConfigured } from "@/server/reposts/repost-reading-model";
import { calendarMonthInWib } from "@/server/reposts/repost-reading-proposal";
import type { ReadingCheck } from "@/server/reposts/repost-reading-checks";
import type { ReadingBody } from "@/server/reposts/repost-reading-request";
import {
  askReader,
  gatherReadingMaterial,
  readingInputsOf,
  runAndLogReading,
  sentSourcesOf,
  withStorableTexts,
} from "@/server/reposts/repost-reading-service";
import { STAFF_EDITOR_ROLE } from "@/server/reposts/repost-staff-mutation";
import type { WebsiteSkipReason } from "@/server/reposts/repost-reading-website";

// The role is the live one that the route's role gate returned, never a value from the token.
export type HostedReadingActor = { userId: string; role: AppRole };

export type HostedReadingBody = Pick<ReadingBody, "documentKey" | "websiteUrl">;

export type HostedReadingResult = {
  proposal: HostedProposal;
  checks: ReadingCheck[];
  imageCutOff: boolean;
  imagesSent: number;
  // Stored positions of the images that were not sent.
  leftOutImagePositions: number[];
  documentRead: boolean;
  websiteRead: boolean;
  websiteSkipReason: WebsiteSkipReason | null;
};

// The checks that let an institution member use the hosted competition's reader, as for its posters.
// Returns the competition's saved description, which the proposal leaves alone when it is not empty.
export const assertHostMayReadCompetition = async (
  db: Database,
  userId: string,
  competitionId: string,
): Promise<string> => {
  const { competition } = await assertHostMayEditHostedCompetition(db, userId, competitionId);
  await assertNoPendingHostCheck(db, competitionId);
  return competition.description;
};

/**
 * Presigns the upload of the one document the reader may be handed, after the same checks as the
 * reading. It writes nothing to the database: the reading deletes the object right after it has
 * read it.
 */
export const createHostedReadingDocumentUploadGrant = async (
  userId: string,
  competitionId: string,
  file: { contentType: unknown; sizeBytes: unknown },
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<ReadingDocumentUploadGrant> => {
  await assertHostMayReadCompetition(db, userId, competitionId);
  return presignReadingDocumentUpload(competitionId, file, now);
};

type HostedReadingRun = {
  actor: HostedReadingActor;
  competitionId: string;
  currentDescription: string;
  documentKey: string | null;
  websiteUrl: string | null;
  db: Database;
  now: Date;
  usage: ReadingUsage;
  progress: ReadingProgress;
};

const runHostedReading = async (run: HostedReadingRun): Promise<HostedReadingResult> => {
  const {
    actor,
    competitionId,
    currentDescription,
    documentKey,
    websiteUrl,
    db,
    now,
    usage,
    progress,
  } = run;
  if (!isRepostReadingConfigured()) throw readingUnavailableError();
  // DEC-0326: a platform_ops reading touches no counter, so it also runs while Redis is down.
  if (actor.role !== STAFF_EDITOR_ROLE) await assertReadingWithinBounds(actor.userId);

  const material = await gatherReadingMaterial(
    { caption: "", documentKey, guidebooks: [], websiteUrl },
    competitionId,
    actor.userId,
    db,
    progress,
  );
  const params = buildHostedReadingParams(readingInputsOf("", material));
  const answer = withStorableTexts(await askReader(params, usage));
  const today = calendarMonthInWib(now);
  const built = buildHostedProposal(answer, today, currentDescription);
  const checked = applyHostedReadingChecks(answer, built, sentSourcesOf("", material), today);
  return {
    proposal: checked.proposal,
    checks: checked.checks,
    imageCutOff: checked.imageCutOff,
    imagesSent: material.images.blocks.length,
    leftOutImagePositions: material.images.leftOutPositions,
    documentRead: material.documents.length > 0,
    websiteRead: material.website.websiteRead,
    websiteSkipReason: material.website.websiteSkipReason,
  };
};

/**
 * Reads the stored posters, the optional document and the optional website page of a hosted
 * competition the caller may edit, and returns the proposal for the editor. It writes nothing to the
 * competition and keeps neither the document nor the page: the document is deleted once the reading
 * ends, whatever its outcome.
 */
export const readHostedCompetitionForProposal = async (
  actor: HostedReadingActor,
  competitionId: string,
  body: HostedReadingBody,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<HostedReadingResult> => {
  const documentKey =
    body.documentKey === null
      ? null
      : assertReadingDocumentKeyBelongsToCompetition(competitionId, body.documentKey);
  const currentDescription = await assertHostMayReadCompetition(db, actor.userId, competitionId);

  try {
    const usage: ReadingUsage = { inputTokens: null, outputTokens: null };
    const progress: ReadingProgress = { websiteRead: false };
    const run: HostedReadingRun = {
      actor,
      competitionId,
      currentDescription,
      documentKey,
      websiteUrl: body.websiteUrl,
      db,
      now,
      usage,
      progress,
    };
    return await runAndLogReading({ competitionId, userId: actor.userId, usage, progress }, () =>
      runHostedReading(run),
    );
  } finally {
    if (documentKey !== null) await deleteReadingDocument(competitionId, documentKey);
  }
};
