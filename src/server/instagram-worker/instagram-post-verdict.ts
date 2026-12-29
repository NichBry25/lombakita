import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-post-verdict");

import { logger } from "@/lib/logger";
import type { Database } from "@/server/db/client";
import { findPostgresDriverError } from "@/server/db/postgres-driver-error";
import { registrableDomainOf } from "@/server/host-trust/email-domain";
import {
  findDuplicateMatch,
  loadDuplicateTargets,
  type DuplicateSubject,
} from "@/server/instagram-worker/instagram-duplicate-check";
import type { DownloadedImage } from "@/server/instagram-worker/instagram-graph-client";
import { toMatchKey } from "@/server/instagram-worker/instagram-match-key";
import { readingOfOpenCabang } from "@/server/instagram-worker/instagram-open-cabang";
import {
  collectionNamesOf,
  isPriceStated,
  isPriceWithoutAmount,
  isPrizeForWinners,
  latestCloseOf,
  notLombaLineOf,
  skipReasonOf,
  withPostDayAsRegistrationStart,
  withPosterValuesAsDefault,
  type NotLombaReason,
  type PostSkipReason,
} from "@/server/instagram-worker/instagram-post-checks";
import {
  markedImagePositionsOf,
  unprovenWatermarkLineCountOf,
} from "@/server/instagram-worker/instagram-promo-accounts";
import { holdsAtSignOutsidePath, hostOfLink } from "@/server/instagram-worker/instagram-promo-site";
import {
  IGNORED_NOT_LOMBA_NOTE,
  UNPROVEN_COLLECTION_NOTE,
} from "@/server/instagram-worker/instagram-review-notes";
import { isBody } from "@/server/reposts/repost-body-readers";
import { RepostError } from "@/server/reposts/repost-error";
import type { RepostInput } from "@/server/reposts/repost-fields";
import type { CheckedRepostReading, ReadingSource } from "@/server/reposts/repost-reading-checks";
import {
  objectsOf,
  textOf,
  type CalendarMonth,
  type JsonObject,
} from "@/server/reposts/repost-reading-proposal";
import { readRegistrationWays } from "@/server/reposts/repost-registration-way";
import { isSharedHost } from "@/server/reposts/repost-shared-hosts";

export type PostReading = {
  answer: unknown;
  reading: CheckedRepostReading;
  sentSources: ReadingSource[];
  // Every slide that downloaded, which a second reading is sent again.
  downloadedImages: DownloadedImage[];
  // The downloaded images whose blocks the reading saw, in slide order.
  sentImages: DownloadedImage[];
  yearReference: CalendarMonth;
};

export type PostKeys = DuplicateSubject;

// What an answer gives the draft it makes.
export type DraftReading = {
  // The answer and the reading without the cabang that have closed.
  answer: unknown;
  reading: CheckedRepostReading;
  withPosterDefaults: RepostInput;
  // The positions of the sent images the draft leaves out.
  markedPositions: ReadonlySet<number>;
  // What staff are told of each line of the answer that did not end the post.
  ignoredVerdictNotes: string[];
  keys: PostKeys;
  possibleDuplicateOfId: string | null;
};

export type UnsettledVerdictCause = "unreadable_reason" | "images_not_seen";

export type PostVerdict =
  | { kind: "draft"; draft: DraftReading }
  | { kind: "every_image_marked" }
  | { kind: "mark_without_image" }
  | { kind: "unsettled"; cause: UnsettledVerdictCause }
  | { kind: "not_lomba"; reason: NotLombaReason | "several_lomba" }
  // answer and proposal are those of the post without its closed cabang.
  | { kind: "skipped"; reason: PostSkipReason; answer: unknown; proposal: RepostInput }
  | { kind: "duplicate"; keys: PostKeys; targetId: string | null };

const cabangOfAnswer = (answer: unknown): JsonObject[] =>
  objectsOf(isBody(answer) ? answer.cabang : undefined);

const holdsPrize = (cabang: JsonObject): boolean =>
  objectsOf(cabang.prizes).some((row) => isPrizeForWinners(textOf(row.title), textOf(row.text)));

const holdsWayToRegister = (cabang: JsonObject): boolean => {
  if (textOf(cabang.registration_link) !== "") return true;
  if (textOf(cabang.registration_instructions) !== "") return true;
  return readRegistrationWays(cabang.registration_ways).some((way) => way.kind !== "not_stated");
};

const holdsPrizeAndWayToRegister = (cabang: JsonObject): boolean =>
  holdsPrize(cabang) && holdsWayToRegister(cabang);

// A missing prize never drops a post with a cabang, and no reason stands against a cabang that shows
// a prize and a way to register.
const isContradictedByAnswer = (
  reason: NotLombaReason | "unreadable_reason",
  answer: unknown,
): boolean => {
  const cabang = cabangOfAnswer(answer);
  if (reason === "no_prize" && cabang.length > 0) return true;
  return cabang.some(holdsPrizeAndWayToRegister);
};

// The reason of the not_lomba line that counts, or null. A line the answer speaks against is logged.
const notLombaReasonOf = (
  postId: string,
  answer: unknown,
): NotLombaReason | "unreadable_reason" | null => {
  const line = notLombaLineOf(answer);
  if (line === null) return null;
  const reason = line === "unreadable_reason" ? line : line.reason;
  if (!isContradictedByAnswer(reason, answer)) return reason;
  logger.info("instagram.worker.not_lomba_ignored", { postId, reason });
  return null;
};

// The registrable domain of a site of its own. A page on a shared host or an email address can be
// anyone's, so it is no site.
const signUpSiteOf = (cabang: JsonObject): string | null => {
  const link = textOf(cabang.registration_link);
  if (holdsAtSignOutsidePath(link)) return null;
  const host = hostOfLink(link);
  if (host === null || isSharedHost(host)) return null;
  return registrableDomainOf(host);
};

// One event can list many cabang, so the names alone prove no collection.
const isProvenCollection = (names: readonly string[], answer: unknown): boolean => {
  const sites = cabangOfAnswer(answer).map(signUpSiteOf);
  const distinctSites = new Set(sites.filter((site) => site !== null));
  return names.length >= 2 && distinctSites.size >= 2;
};

// "several_lomba" for a proven collection line, or null. A line without proof is logged.
const collectionReasonOf = (postId: string, answer: unknown): "several_lomba" | null => {
  const names = collectionNamesOf(answer);
  if (names === null) return null;
  if (isProvenCollection(names, answer)) return "several_lomba";
  logger.info("instagram.worker.collection_unproven", { postId });
  return null;
};

// The line that ends the post, or null. A proven collection line counts also beside a not_lomba line
// whose reason cannot be read.
const endingReasonOf = (
  postId: string,
  answer: unknown,
): NotLombaReason | "several_lomba" | "unreadable_reason" | null => {
  const notLombaReason = notLombaReasonOf(postId, answer);
  if (notLombaReason !== null && notLombaReason !== "unreadable_reason") return notLombaReason;
  return collectionReasonOf(postId, answer) ?? notLombaReason;
};

// For an answer no line has ended, so each such line it holds was ignored. A missing prize has a note
// of its own, and a reason that cannot be read says nothing.
const ignoredVerdictNotesOf = (answer: unknown): string[] => {
  const notes: string[] = [];
  const line = notLombaLineOf(answer);
  if (line !== null && line !== "unreadable_reason" && line.reason !== "no_prize") {
    notes.push(IGNORED_NOT_LOMBA_NOTE);
  }
  if (collectionNamesOf(answer) !== null) notes.push(UNPROVEN_COLLECTION_NOTE);
  return notes;
};

// The words of a line are a third party's print, so only the count is logged.
const logUnprovenWatermarkLines = (postId: string, answer: unknown): void => {
  const count = unprovenWatermarkLineCountOf(answer);
  if (count === 0) return;
  logger.info("instagram.worker.watermark_lines_ignored", { postId, count });
};

const keysOf = (proposal: RepostInput): PostKeys => ({
  judulKey: toMatchKey(proposal.title ?? ""),
  organizerKey: toMatchKey(proposal.organizerDisplayName ?? ""),
  latestCloseAt: latestCloseOf(proposal),
});

type JudgedPost = { id: string; imageCount: number; timestamp: Date };

type Judging = { post: JudgedPost; db: Database; now: Date };

// What the whole answer says of its draft, beside what its cabang give.
type AnswerFindings = Pick<DraftReading, "markedPositions" | "ignoredVerdictNotes">;

// What the open cabang of the answer make of the post: a skip, a duplicate or a draft.
const verdictOfOpenCabang = async (
  read: PostReading,
  findings: AnswerFindings,
  { post, db, now }: Judging,
): Promise<PostVerdict> => {
  const openCabang = readingOfOpenCabang(read, now);
  const { answer } = openCabang;
  const reading = withPostDayAsRegistrationStart(openCabang.reading, answer, post.timestamp);
  const withPosterDefaults = withPosterValuesAsDefault(reading);
  const skipReason = skipReasonOf(withPosterDefaults, now);
  if (skipReason !== null) {
    return { kind: "skipped", reason: skipReason, answer, proposal: withPosterDefaults };
  }

  const keys = keysOf(withPosterDefaults);
  const duplicate = findDuplicateMatch(keys, await loadDuplicateTargets(db), now);
  if (duplicate?.kind === "clear") {
    return { kind: "duplicate", keys, targetId: duplicate.targetId };
  }

  const possibleDuplicateOfId = duplicate === null ? null : duplicate.targetId;
  const draft = {
    answer,
    reading,
    withPosterDefaults,
    ...findings,
    keys,
    possibleDuplicateOfId,
  };
  return { kind: "draft", draft };
};

/**
 * What one answer makes of the post: a mark on its pictures first, then a not_lomba or a collection
 * line, then what its open cabang give. Logs each line of the answer it ignores and writes nothing.
 */
export const verdictOfReading = async (
  read: PostReading,
  judging: Judging,
): Promise<PostVerdict> => {
  const { post } = judging;
  const markedPositions = markedImagePositionsOf(read.answer, read.sentImages.length);
  logUnprovenWatermarkLines(post.id, read.answer);
  if (typeof markedPositions === "string") return { kind: markedPositions };

  const reason = endingReasonOf(post.id, read.answer);
  if (reason === null) {
    const ignoredVerdictNotes = ignoredVerdictNotesOf(read.answer);
    return verdictOfOpenCabang(read, { markedPositions, ignoredVerdictNotes }, judging);
  }
  if (reason === "unreadable_reason") return { kind: "unsettled", cause: reason };
  // A verdict on a post the reader did not see in full is not final.
  if (read.sentImages.length < post.imageCount) {
    return { kind: "unsettled", cause: "images_not_seen" };
  }
  return { kind: "not_lomba", reason };
};

const countOf = (cabang: JsonObject[], holds: (one: JsonObject) => boolean): number =>
  cabang.filter(holds).length;

const holdsSignUpLink = (cabang: JsonObject): boolean => textOf(cabang.registration_link) !== "";

// Compares the open cabang of the two answers by count: the cabang, the stated prices, the sign-up
// links and the prizes for winners. A price of the second without its amount counts as lost.
const losesNothingOfFirstAnswer = (second: DraftReading, first: DraftReading): boolean => {
  const secondCabang = cabangOfAnswer(second.answer);
  const firstCabang = cabangOfAnswer(first.answer);
  if (secondCabang.length < firstCabang.length) return false;
  if (secondCabang.some(isPriceWithoutAmount)) return false;
  if (countOf(secondCabang, isPriceStated) < countOf(firstCabang, isPriceStated)) return false;
  if (countOf(secondCabang, holdsSignUpLink) < countOf(firstCabang, holdsSignUpLink)) return false;
  return countOf(secondCabang, holdsPrize) >= countOf(firstCabang, holdsPrize);
};

type AnswerSource = { read: PostReading; draft: DraftReading };

type SecondAnswer = { read: PostReading; verdict: PostVerdict };

type SecondAnswerRefusal = "no_draft" | "loses_content" | "other_images" | "every_image_marked";

// The number of an image names the same picture in both readings only when both saw the same ones.
const sawSameImages = (second: PostReading, first: PostReading): boolean =>
  second.sentImages.length === first.sentImages.length &&
  second.sentImages.every((image, position) => image === first.sentImages[position]);

// The second answer as the source of the draft, leaving out what either reading marked, or why the
// first answer makes the draft.
const sourceFromSecondAnswer = (
  { read, verdict }: SecondAnswer,
  first: AnswerSource,
): AnswerSource | SecondAnswerRefusal => {
  if (verdict.kind !== "draft") return "no_draft";
  const { draft } = verdict;
  if (!losesNothingOfFirstAnswer(draft, first.draft)) return "loses_content";
  if (!sawSameImages(read, first.read)) return "other_images";
  const markedPositions = new Set([...first.draft.markedPositions, ...draft.markedPositions]);
  const isEveryImageMarked =
    markedPositions.size > 0 && markedPositions.size === read.sentImages.length;
  if (isEveryImageMarked) return "every_image_marked";
  return { read, draft: { ...draft, markedPositions } };
};

// Never the message, which can print the values of a database statement.
const errorNameOrCodeOf = (error: unknown): string => {
  if (error instanceof RepostError) return error.code;
  const databaseCode = findPostgresDriverError(error)?.code;
  if (databaseCode !== undefined) return databaseCode;
  return error instanceof Error ? error.name : "unknown";
};

// Null when the second reading fails in any way, so that it never costs the post its first answer.
const secondAnswerOf = async (
  readAgain: () => Promise<PostReading>,
  judging: Judging,
): Promise<SecondAnswer | null> => {
  try {
    const read = await readAgain();
    const verdict = await verdictOfReading(read, judging);
    return { read, verdict };
  } catch (error) {
    const details = { postId: judging.post.id, error: errorNameOrCodeOf(error) };
    logger.warn("instagram.worker.second_reading_failed", details);
    return null;
  }
};

/**
 * The reading the draft is made from. readAgain is called, once, only when an open cabang of the
 * first answer states a price without an amount, and throws when no second reading is made. The
 * second answer is chosen when it makes a draft that loses nothing of the first, from the same images
 * and with an image left that neither reading marked.
 */
export const chosenAnswerOf = async (
  first: AnswerSource,
  readAgain: () => Promise<PostReading>,
  judging: Judging,
): Promise<AnswerSource> => {
  if (!cabangOfAnswer(first.draft.answer).some(isPriceWithoutAmount)) return first;
  const second = await secondAnswerOf(readAgain, judging);
  if (second === null) return first;
  const source = sourceFromSecondAnswer(second, first);
  if (typeof source !== "string") return source;
  const details = { postId: judging.post.id, cause: source };
  logger.info("instagram.worker.second_answer_not_chosen", details);
  return first;
};
