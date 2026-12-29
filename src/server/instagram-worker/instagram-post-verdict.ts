import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-post-verdict");

import { logger } from "@/lib/logger";
import type { Database } from "@/server/db/client";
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
import { hostOfLink } from "@/server/instagram-worker/instagram-promo-site";
import { isBody } from "@/server/reposts/repost-body-readers";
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

// The registrable domain, so two pages of one shared host are one site. A shared host that is itself
// a public suffix has no registrable domain and stands for itself.
const signUpSiteOf = (cabang: JsonObject): string | null => {
  const host = hostOfLink(textOf(cabang.registration_link));
  if (host === null) return null;
  return registrableDomainOf(host) ?? (isSharedHost(host) ? host : null);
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

// What the open cabang of the answer make of the post: a skip, a duplicate or a draft.
const verdictOfOpenCabang = async (
  read: PostReading,
  markedPositions: ReadonlySet<number>,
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
    markedPositions,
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

  const reason = notLombaReasonOf(post.id, read.answer) ?? collectionReasonOf(post.id, read.answer);
  if (reason === null) return verdictOfOpenCabang(read, markedPositions, judging);
  if (reason === "unreadable_reason") return { kind: "unsettled", cause: reason };
  // A verdict on a post the reader did not see in full is not final.
  if (read.sentImages.length < post.imageCount) {
    return { kind: "unsettled", cause: "images_not_seen" };
  }
  return { kind: "not_lomba", reason };
};

/** True for a cabang of the answer that says a price is stated and gives no amount. */
export const isPriceWithoutAmount = (cabang: JsonObject): boolean => {
  if (textOf(cabang.fee_state) !== "stated") return false;
  return !objectsOf(cabang.fee_waves).some((wave) => Number.isInteger(wave.amount_idr));
};

const statesPriceWithoutAmount = (answer: unknown): boolean =>
  cabangOfAnswer(answer).some(isPriceWithoutAmount);

const holdsEveryAmountAndCabang = (second: DraftReading, first: DraftReading): boolean => {
  if (statesPriceWithoutAmount(second.answer)) return false;
  return cabangOfAnswer(second.answer).length >= cabangOfAnswer(first.answer).length;
};

export type AnswerSource = { read: PostReading; draft: DraftReading };

export type SecondReadingSteps = {
  // Null when the second reading was not made or failed.
  readAgain: () => Promise<PostReading | null>;
  // True when the save of this answer's draft would end the post for a link another listing holds.
  endsAsLinkDuplicate: (source: AnswerSource) => Promise<boolean>;
};

/**
 * The reading the draft is made from. readAgain is called, once, only when an open cabang of the
 * first answer states a price without an amount and that answer is no link duplicate. Its answer is
 * chosen when it makes a draft too, holds every amount and holds as many open cabang as the first.
 */
export const chosenAnswerOf = async (
  first: AnswerSource,
  { readAgain, endsAsLinkDuplicate }: SecondReadingSteps,
  judging: Judging,
): Promise<AnswerSource> => {
  if (!statesPriceWithoutAmount(first.draft.answer)) return first;
  if (await endsAsLinkDuplicate(first)) return first;
  const secondRead = await readAgain();
  if (secondRead === null) return first;
  const second = await verdictOfReading(secondRead, judging);
  if (second.kind !== "draft") return first;
  if (!holdsEveryAmountAndCabang(second.draft, first.draft)) return first;
  const chosen = { read: secondRead, draft: second.draft };
  const isSecondDuplicate = await endsAsLinkDuplicate(chosen);
  return isSecondDuplicate ? first : chosen;
};
