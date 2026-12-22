import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-promo-post");

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { logger } from "@/lib/logger";
import { REPOST_IMAGE_EXTENSIONS } from "@/lib/reposts/repost-image-rules";
import {
  attachCompetitionImage,
  competitionImageKeyPrefix,
  deleteObjectAfterCommit,
} from "@/server/competitions/competition-image-service";
import type { Database } from "@/server/db/client";
import {
  downloadInstagramImage,
  fetchRecentInstagramMedia,
  InstagramGraphError,
  type DownloadedImage,
  type InstagramGraphCredentials,
  type InstagramMedia,
} from "@/server/instagram-worker/instagram-graph-client";
import {
  findDuplicateMatch,
  loadDuplicateTargets,
  type DuplicateSubject,
} from "@/server/instagram-worker/instagram-duplicate-check";
import { toMatchKey } from "@/server/instagram-worker/instagram-match-key";
import { chooseOrganiserPost } from "@/server/instagram-worker/instagram-organiser-poster";
import {
  needsPosterReading,
  latestCloseOf,
  skipReasonOf,
  withPosterValuesAsDefault,
} from "@/server/instagram-worker/instagram-post-checks";
import {
  organiserHandleOf,
  type PromoInstagramAccount,
} from "@/server/instagram-worker/instagram-promo-accounts";
import {
  buildWorkerReviewNotes,
  type OrganiserPosterState,
} from "@/server/instagram-worker/instagram-review-notes";
import {
  claimInstagramPost,
  finishInstagramPost,
  markInstagramPostReadingFailed,
  releaseInstagramPostClaim,
  type SeenPostFinish,
} from "@/server/instagram-worker/instagram-seen-post-store";
import { INSTAGRAM_WORKER_USER_ID } from "@/server/instagram-worker/instagram-worker-account";
import { reserveWorkerModelCall } from "@/server/instagram-worker/instagram-worker-call-cap";
import { OperatorActorError } from "@/server/platform-ops/operator-actor";
import { RepostError } from "@/server/reposts/repost-error";
import type { RepostInput, RepostRow } from "@/server/reposts/repost-fields";
import { repostLinkKey } from "@/server/reposts/repost-link-key";
import { findRepostLinkHolderId } from "@/server/reposts/repost-link-guard";
import type { CheckedRepostReading } from "@/server/reposts/repost-reading-checks";
import { ReadingServiceFailure } from "@/server/reposts/repost-reading-error";
import { readPromoPostInMemory } from "@/server/reposts/repost-reading-service";
import {
  createStaffRepostDraft,
  replaceWorkerReviewNotes,
  type WorkerDraftColumns,
} from "@/server/reposts/repost-staff-service";
import { putObject } from "@/server/storage/r2.client";

export const PROMO_POST_MAX_AGE_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_PAYMENT_REQUIRED = 402;
const HTTP_FORBIDDEN = 403;

export type PromoPostContext = {
  db: Database;
  now: Date;
  credentials: InstagramGraphCredentials;
};

export type RunStopReason =
  | "key_refused"
  | "model_refused"
  | "reading_unavailable"
  | "token_refused"
  | "actor_refused";

export type PromoPostResult =
  | { kind: "too_old" }
  | { kind: "already_claimed" }
  | { kind: "cap_reached" }
  | { kind: "run_stopped"; reason: RunStopReason }
  | {
      kind: "recorded";
      outcome: SeenPostFinish["outcome"] | "reading_failed";
      draftId: string | null;
    };

type PostRun = {
  post: InstagramMedia;
  account: PromoInstagramAccount;
  context: PromoPostContext;
  // Requests the post has sent. One the service refused by status, or that was never made, is not counted.
  modelCallsSent: number;
};

type PostReading = { answer: unknown; reading: CheckedRepostReading };

type ReadStep = { kind: "read"; value: PostReading } | { kind: "ended"; result: PromoPostResult };

const endedWith = (result: PromoPostResult): ReadStep => ({ kind: "ended", result });

type PostKeys = DuplicateSubject;

type FinishDetails = Omit<SeenPostFinish, "modelCalls">;

type SkippedOutcome = "carousel" | "video" | "no_title" | "closed" | "school_only";

const isTooOld = (post: InstagramMedia, now: Date): boolean =>
  post.timestamp.getTime() < now.getTime() - PROMO_POST_MAX_AGE_DAYS * DAY_MS;

const markReadingFailed = (run: PostRun, spendAttempt: boolean): Promise<void> =>
  markInstagramPostReadingFailed(run.context.db, run.post.id, {
    spendAttempt,
    modelCalls: run.modelCallsSent,
  });

const finishPost = async (run: PostRun, details: FinishDetails): Promise<PromoPostResult> => {
  const finish = { ...details, modelCalls: run.modelCallsSent };
  const finished = await finishInstagramPost(run.context.db, run.post.id, finish);
  if (!finished) logger.warn("instagram.worker.claim-lost", { postId: run.post.id });
  return { kind: "recorded", outcome: details.outcome, draftId: details.draftId };
};

const finishSkipped = (run: PostRun, outcome: SkippedOutcome): Promise<PromoPostResult> =>
  finishPost(run, {
    outcome,
    draftId: null,
    duplicateOfId: null,
    judulKey: null,
    organizerKey: null,
    latestCloseAt: null,
  });

const finishAsDuplicate = (
  run: PostRun,
  keys: PostKeys,
  duplicateOfId: string | null,
): Promise<PromoPostResult> =>
  finishPost(run, { outcome: "duplicate", draftId: null, duplicateOfId, ...keys });

const unreadableMediaOutcomeOf = (post: InstagramMedia): "carousel" | "video" | null => {
  if (post.mediaType === "IMAGE") return null;
  return post.mediaType === "CAROUSEL_ALBUM" ? "carousel" : "video";
};

const runStopReasonOf = (error: RepostError): RunStopReason | null => {
  if (error instanceof ReadingServiceFailure) {
    const status = error.serviceStatus;
    if (status === HTTP_UNAUTHORIZED || status === HTTP_FORBIDDEN) return "key_refused";
    if (status === HTTP_BAD_REQUEST || status === HTTP_PAYMENT_REQUIRED) return "model_refused";
  }
  if (error.code === "repost_reading_unavailable") return "reading_unavailable";
  return null;
};

// A request refused as malformed fails the same way on every run, so it spends one of the post's
// tries. A refused key, a billing refusal or a missing reader is not the post's fault.
const spendsAttemptOnStop = (error: RepostError): boolean =>
  error instanceof ReadingServiceFailure && error.serviceStatus === HTTP_BAD_REQUEST;

const endAfterRefusedReading = async (run: PostRun, error: RepostError): Promise<ReadStep> => {
  const reason = runStopReasonOf(error);
  if (reason !== null) {
    await markReadingFailed(run, spendsAttemptOnStop(error));
    return endedWith({ kind: "run_stopped", reason });
  }
  run.modelCallsSent += 1;
  await markReadingFailed(run, true);
  return endedWith({ kind: "recorded", outcome: "reading_failed", draftId: null });
};

const askReader = async (run: PostRun, posterBytes: Uint8Array | null): Promise<ReadStep> => {
  const { post, account, context } = run;
  const input = { postId: post.id, account, caption: post.caption, posterBytes };
  try {
    const read = await readPromoPostInMemory(input, context.now);
    run.modelCallsSent += 1;
    return { kind: "read", value: { answer: read.answer, reading: read.reading } };
  } catch (error) {
    if (!(error instanceof RepostError)) throw error;
    return endAfterRefusedReading(run, error);
  }
};

// Counts the next request before it is sent. At the day's ceiling it gives the claim back, so the
// post is read again on a later day.
const stopAtCeiling = async (run: PostRun): Promise<ReadStep | null> => {
  const { db, now } = run.context;
  const reserved = await reserveWorkerModelCall(db, now);
  if (reserved) return null;
  await releaseInstagramPostClaim(db, run.post.id);
  return endedWith({ kind: "cap_reached" });
};

const readCaptionOnly = async (run: PostRun): Promise<ReadStep> => {
  const stopped = await stopAtCeiling(run);
  if (stopped !== null) return stopped;
  return askReader(run, null);
};

const readCaptionWithPoster = async (run: PostRun, posterBytes: Uint8Array): Promise<ReadStep> => {
  const stopped = await stopAtCeiling(run);
  if (stopped !== null) return stopped;
  return askReader(run, posterBytes);
};

// The promo image is held in memory for one reading and never stored.
const downloadPromoImage = async (post: InstagramMedia): Promise<DownloadedImage | null> => {
  if (post.mediaUrl === null) return null;
  return downloadInstagramImage(post.mediaUrl);
};

// With no caption the image is the whole post, so a failed download is retried on a later run as
// a failed reading is, up to the post's last try.
const endAfterMissingImage = async (run: PostRun): Promise<ReadStep> => {
  await markReadingFailed(run, true);
  return endedWith({ kind: "recorded", outcome: "reading_failed", draftId: null });
};

const readWithPromoPoster = async (
  run: PostRun,
  captionReading: PostReading | null,
): Promise<ReadStep> => {
  const image = await downloadPromoImage(run.post);
  if (image !== null) return readCaptionWithPoster(run, image.bytes);
  if (captionReading !== null) return { kind: "read", value: captionReading };
  return endAfterMissingImage(run);
};

// The caption is read first. The poster is read as well only when the caption lacks what a draft
// needs, and its reading replaces the caption's.
const readPost = async (run: PostRun): Promise<ReadStep> => {
  if (run.post.caption === "") return readWithPromoPoster(run, null);
  const captionStep = await readCaptionOnly(run);
  if (captionStep.kind === "ended") return captionStep;
  if (!needsPosterReading(captionStep.value.reading)) return captionStep;
  return readWithPromoPoster(run, captionStep.value);
};

type OrganiserSource = { handle: string; post: InstagramMedia; image: DownloadedImage | null };

type OrganiserLookup =
  | { kind: "token_refused" }
  | { kind: "looked_up"; source: OrganiserSource | null };

type OrganiserFeed = { kind: "feed"; media: InstagramMedia[] } | { kind: "token_refused" };

const fetchOrganiserFeed = async (
  handle: string,
  credentials: InstagramGraphCredentials,
): Promise<OrganiserFeed> => {
  try {
    return { kind: "feed", media: await fetchRecentInstagramMedia(handle, credentials) };
  } catch (error) {
    const isTokenRefused = error instanceof InstagramGraphError && error.kind === "token_refused";
    if (isTokenRefused) return { kind: "token_refused" };
    return { kind: "feed", media: [] };
  }
};

const lookUpOrganiserPost = async (
  run: PostRun,
  answer: unknown,
  judulKey: string,
): Promise<OrganiserLookup> => {
  const handle = organiserHandleOf(answer);
  if (handle === null) return { kind: "looked_up", source: null };
  const feed = await fetchOrganiserFeed(handle, run.context.credentials);
  if (feed.kind === "token_refused") return feed;
  const post = chooseOrganiserPost(feed.media, judulKey, run.post.timestamp);
  if (post === null) return { kind: "looked_up", source: null };
  const image = post.mediaUrl === null ? null : await downloadInstagramImage(post.mediaUrl);
  return { kind: "looked_up", source: { handle, post, image } };
};

const keysOf = (proposal: RepostInput): PostKeys => ({
  judulKey: toMatchKey(proposal.title ?? ""),
  organizerKey: toMatchKey(proposal.organizerDisplayName ?? ""),
  latestCloseAt: latestCloseOf(proposal),
});

// Only an organiser post that was read names the source. The reading's own source account is the
// promo account, so it never reaches the draft.
const withInstagramSource = (base: RepostInput, source: OrganiserSource | null): RepostInput => {
  const input: RepostInput = { ...base, sourcePlatform: "instagram" };
  delete input.sourceAccount;
  if (source === null) return input;
  input.sourceAccount = `@${source.handle}`;
  if (source.post.permalink !== null) input.originalPostUrl = source.post.permalink;
  return input;
};

type DraftPlan = {
  reading: CheckedRepostReading;
  withPosterDefaults: RepostInput;
  source: OrganiserSource | null;
  possibleDuplicateOfId: string | null;
};

const posterStateOf = (run: PostRun, source: OrganiserSource | null): OrganiserPosterState => {
  if (source === null) return { kind: "no_organiser", promoPermalink: run.post.permalink };
  if (source.image === null) return { kind: "organiser_without_image" };
  return { kind: "organiser_image", handle: source.handle, postedAt: source.post.timestamp };
};

const workerColumnsOf = (
  run: PostRun,
  plan: DraftPlan,
  input: RepostInput,
): WorkerDraftColumns => ({
  repostOrigin: "instagram_worker",
  possibleDuplicateOfId: plan.possibleDuplicateOfId,
  workerReviewNotes: buildWorkerReviewNotes(
    input,
    plan.reading.checks,
    posterStateOf(run, plan.source),
  ),
  organizerInstagramHandle: plan.source === null ? null : plan.source.handle,
});

type DraftTry =
  | { kind: "made"; draft: RepostRow; input: RepostInput }
  | { kind: "refused"; error: unknown; input: RepostInput };

const tryInsertDraft = async (
  run: PostRun,
  plan: DraftPlan,
  input: RepostInput,
): Promise<DraftTry> => {
  const { db, now } = run.context;
  const workerColumns = workerColumnsOf(run, plan, input);
  try {
    const draft = await createStaffRepostDraft(
      INSTAGRAM_WORKER_USER_ID,
      input,
      db,
      now,
      workerColumns,
    );
    return { kind: "made", draft, input };
  } catch (error) {
    return { kind: "refused", error, input };
  }
};

const isInvalidValueFromPosterDefaults = (error: unknown, plan: DraftPlan): boolean => {
  if (!(error instanceof RepostError) || error.code !== "repost_invalid_value") return false;
  return !isDeepStrictEqual(plan.withPosterDefaults, plan.reading.proposal);
};

// A poster value that makes the draft invalid, such as a date before the start, is dropped and the
// draft is made from the reading's own proposal.
const createWorkerDraft = async (run: PostRun, plan: DraftPlan): Promise<DraftTry> => {
  const first = await tryInsertDraft(
    run,
    plan,
    withInstagramSource(plan.withPosterDefaults, plan.source),
  );
  if (first.kind === "made") return first;
  if (!isInvalidValueFromPosterDefaults(first.error, plan)) return first;
  return tryInsertDraft(run, plan, withInstagramSource(plan.reading.proposal, plan.source));
};

const linkKeyOf = (link: string | null | undefined): string | null =>
  link ? repostLinkKey(link) : null;

const finishAsLinkDuplicate = async (
  run: PostRun,
  keys: PostKeys,
  input: RepostInput,
): Promise<PromoPostResult> => {
  const linkKeys = [linkKeyOf(input.registrationUrl), linkKeyOf(input.originalPostUrl)];
  const holderId = await findRepostLinkHolderId(run.context.db, linkKeys);
  return finishAsDuplicate(run, keys, holderId);
};

const isLinkRefusal = (error: RepostError): boolean =>
  error.code === "repost_link_exists" || error.code === "repost_link_removed";

const endAfterRefusedDraft = async (
  run: PostRun,
  keys: PostKeys,
  refused: Extract<DraftTry, { kind: "refused" }>,
): Promise<PromoPostResult> => {
  const { error, input } = refused;
  if (error instanceof OperatorActorError) {
    await markReadingFailed(run, false);
    return { kind: "run_stopped", reason: "actor_refused" };
  }
  if (!(error instanceof RepostError)) throw error;
  if (isLinkRefusal(error)) return finishAsLinkDuplicate(run, keys, input);
  await markReadingFailed(run, true);
  return { kind: "recorded", outcome: "reading_failed", draftId: null };
};

const attachOrganiserPoster = async (
  run: PostRun,
  draftId: string,
  image: DownloadedImage,
): Promise<boolean> => {
  const extension = REPOST_IMAGE_EXTENSIONS[image.contentType];
  const fileKey = `${competitionImageKeyPrefix(draftId)}${randomUUID()}.${extension}`;
  const actor = { kind: "staff", userId: INSTAGRAM_WORKER_USER_ID } as const;
  let isStored = false;
  try {
    await putObject(fileKey, image.bytes, image.contentType);
    isStored = true;
    await attachCompetitionImage(actor, draftId, fileKey, run.context.db);
    return true;
  } catch (error) {
    // A stored object whose attach failed has no image row, so nothing else would ever delete it.
    if (isStored) await deleteObjectAfterCommit(draftId, fileKey);
    const errorName = error instanceof Error ? error.name : "unknown";
    logger.warn("instagram.worker.poster-attach-failed", {
      postId: run.post.id,
      draftId,
      error: errorName,
    });
    return false;
  }
};

const draftOutcomeOf = (
  possibleDuplicateOfId: string | null,
  hasImage: boolean,
): "borderline_draft" | "draft_created" | "no_image_draft" => {
  if (possibleDuplicateOfId !== null) return "borderline_draft";
  return hasImage ? "draft_created" : "no_image_draft";
};

// The notes were written with the draft, before the attach, so a poster that did not attach would
// leave them naming a poster the draft does not have.
const notePosterNotAttached = async (
  run: PostRun,
  plan: DraftPlan,
  made: Extract<DraftTry, { kind: "made" }>,
): Promise<void> => {
  const notes = buildWorkerReviewNotes(made.input, plan.reading.checks, {
    kind: "organiser_without_image",
  });
  try {
    await replaceWorkerReviewNotes(INSTAGRAM_WORKER_USER_ID, made.draft.id, notes, run.context.db);
  } catch (error) {
    const errorName = error instanceof Error ? error.name : "unknown";
    logger.warn("instagram.worker.review-notes-replace-failed", {
      postId: run.post.id,
      draftId: made.draft.id,
      error: errorName,
    });
  }
};

const makeDraftAndFinish = async (
  run: PostRun,
  keys: PostKeys,
  plan: DraftPlan,
): Promise<PromoPostResult> => {
  const attempt = await createWorkerDraft(run, plan);
  if (attempt.kind === "refused") return endAfterRefusedDraft(run, keys, attempt);
  const { draft } = attempt;
  const image = plan.source === null ? null : plan.source.image;
  const hasImage = image !== null && (await attachOrganiserPoster(run, draft.id, image));
  if (image !== null && !hasImage) await notePosterNotAttached(run, plan, attempt);
  return finishPost(run, {
    outcome: draftOutcomeOf(plan.possibleDuplicateOfId, hasImage),
    draftId: draft.id,
    duplicateOfId: null,
    ...keys,
  });
};

const stopRunOnRefusedToken = async (run: PostRun): Promise<PromoPostResult> => {
  await markReadingFailed(run, false);
  return { kind: "run_stopped", reason: "token_refused" };
};

const endReadPost = async (run: PostRun, read: PostReading): Promise<PromoPostResult> => {
  const { db, now } = run.context;
  const withPosterDefaults = withPosterValuesAsDefault(read.reading);
  const skipReason = skipReasonOf(withPosterDefaults, now);
  if (skipReason !== null) return finishSkipped(run, skipReason);

  const keys = keysOf(withPosterDefaults);
  const duplicate = findDuplicateMatch(keys, await loadDuplicateTargets(db), now);
  if (duplicate?.kind === "clear") return finishAsDuplicate(run, keys, duplicate.targetId);

  const organiser = await lookUpOrganiserPost(run, read.answer, keys.judulKey);
  if (organiser.kind === "token_refused") return stopRunOnRefusedToken(run);
  const possibleDuplicateOfId = duplicate === null ? null : duplicate.targetId;
  const plan = {
    reading: read.reading,
    withPosterDefaults,
    source: organiser.source,
    possibleDuplicateOfId,
  };
  return makeDraftAndFinish(run, keys, plan);
};

const endClaimedPost = async (run: PostRun): Promise<PromoPostResult> => {
  const unreadableMedia = unreadableMediaOutcomeOf(run.post);
  if (unreadableMedia !== null) return finishSkipped(run, unreadableMedia);
  const step = await readPost(run);
  if (step.kind === "ended") return step.result;
  return endReadPost(run, step.value);
};

/**
 * Claims one promo post, reads it in memory, checks it and ends it as a worker draft, a recorded
 * skip or a stop for the run. It stores no caption and no promo image.
 */
export const readAndRecordPromoPost = async (
  post: InstagramMedia,
  account: PromoInstagramAccount,
  context: PromoPostContext,
): Promise<PromoPostResult> => {
  const { db, now } = context;
  if (isTooOld(post, now)) return { kind: "too_old" };

  const claimed = await claimInstagramPost(db, { postId: post.id, account }, now);
  if (!claimed) return { kind: "already_claimed" };

  const run: PostRun = { post, account, context, modelCallsSent: 0 };
  try {
    return await endClaimedPost(run);
  } catch (error) {
    await markReadingFailed(run, true);
    throw error;
  }
};
