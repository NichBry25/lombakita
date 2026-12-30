import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-post-verdict");

import { isDeepStrictEqual } from "node:util";
import { logger } from "@/lib/logger";
import type { Database } from "@/server/db/client";
import { findPostgresDriverError } from "@/server/db/postgres-driver-error";
import { isUnderPrivateSuffix, registrableDomainOf } from "@/server/host-trust/email-domain";
import {
  findDuplicateMatch,
  loadDuplicateTargets,
  type DuplicateSubject,
} from "@/server/instagram-worker/instagram-duplicate-check";
import type { DownloadedImage } from "@/server/instagram-worker/instagram-graph-client";
import { containsMatchKey, toMatchKey } from "@/server/instagram-worker/instagram-match-key";
import {
  readingOfOpenCabang,
  type OpenCabangReading,
} from "@/server/instagram-worker/instagram-open-cabang";
import {
  collectionNamesOf,
  isPriceReadInFull,
  isPriceWithoutAmount,
  isPrizeForWinners,
  latestCloseOf,
  notLombaLineOf,
  oneSchoolTextOf,
  priceAmountsOf,
  skipReasonOf,
  withPostDayAsRegistrationStart,
  withPosterValuesAsDefault,
  type NotLombaReason,
  type PostSkipReason,
} from "@/server/instagram-worker/instagram-post-checks";
import {
  markedImagePositionsOf,
  namesImageOutsideList,
  provenImagePositionsOf,
  provesAnyMark,
  unprovenWatermarkLineCountOf,
} from "@/server/instagram-worker/instagram-promo-accounts";
import { holdsAtSignOutsidePath, hostOfLink } from "@/server/instagram-worker/instagram-promo-site";
import {
  differingFeesNote,
  EVERY_IMAGE_MARKED_NOTE,
  IGNORED_NOT_LOMBA_NOTE,
  oneSchoolNote,
  otherPricesNote,
  UNPLACED_MARK_NOTE,
  UNPROVEN_COLLECTION_NOTE,
  type CabangFee,
  type CabangPrice,
} from "@/server/instagram-worker/instagram-review-notes";
import { isBody } from "@/server/reposts/repost-body-readers";
import { MAX_CATEGORY_TITLE_LENGTH } from "@/server/reposts/repost-category-fields";
import { RepostError } from "@/server/reposts/repost-error";
import type { RepostInput } from "@/server/reposts/repost-fields";
import {
  checkedReadingOfAnswer,
  type CheckedRepostReading,
  type ReadingSource,
} from "@/server/reposts/repost-reading-checks";
import { cabangNameOf, rupiahOf } from "@/server/reposts/repost-reading-left-out";
import {
  objectsOf,
  proposedCabangOf,
  textOf,
  type CalendarMonth,
  type JsonObject,
} from "@/server/reposts/repost-reading-proposal";
import { cutToWholeCharacters } from "@/server/reposts/repost-reading-request";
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
  // What staff are told of the answers of the readings, beside what their cabang give: verdict lines
  // and marks that did not end the post, and prices of a second reading.
  answerNotes: string[];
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

// Many a post of a lomba says nothing of its judges, its winners or its prizes.
const REASONS_A_CABANG_OUTWEIGHS: ReadonlySet<NotLombaReason | "unreadable_reason"> = new Set([
  "not_judged",
  "no_winners",
  "no_prize",
]);

// Such a reason never drops a post with a cabang, and no reason stands against a cabang that shows
// a prize and a way to register. openAnswer holds the cabang the draft would hold.
const isContradictedByAnswer = (
  reason: NotLombaReason | "unreadable_reason",
  openAnswer: unknown,
): boolean => {
  const cabang = cabangOfAnswer(openAnswer);
  if (REASONS_A_CABANG_OUTWEIGHS.has(reason) && cabang.length > 0) return true;
  return cabang.some(holdsPrizeAndWayToRegister);
};

// The reason of the not_lomba line that counts, or null. A line the open cabang speak against is
// logged.
const notLombaReasonOf = (
  postId: string,
  answer: unknown,
  openAnswer: unknown,
): NotLombaReason | "unreadable_reason" | null => {
  const line = notLombaLineOf(answer);
  if (line === null) return null;
  const reason = line === "unreadable_reason" ? line : line.reason;
  if (!isContradictedByAnswer(reason, openAnswer)) return reason;
  logger.info("instagram.worker.not_lomba_ignored", { postId, reason });
  return null;
};

// The registrable domain of a site of its own. A page on a shared host, a name under a private
// suffix or an email address can be anyone's, so it is no site.
const signUpSiteOf = (cabang: JsonObject): string | null => {
  const link = textOf(cabang.registration_link);
  if (holdsAtSignOutsidePath(link)) return null;
  const host = hostOfLink(link);
  if (host === null || isSharedHost(host) || isUnderPrivateSuffix(host)) return null;
  return registrableDomainOf(host);
};

const namesSeveralCompetitions = (names: readonly string[]): boolean => names.length >= 2;

// One event can list many cabang, so the names alone prove no collection.
const isProvenCollection = (names: readonly string[], answer: unknown): boolean => {
  const sites = cabangOfAnswer(answer).map(signUpSiteOf);
  const distinctSites = new Set(sites.filter((site) => site !== null));
  return namesSeveralCompetitions(names) && distinctSites.size >= 2;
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
  openAnswer: unknown,
): NotLombaReason | "several_lomba" | "unreadable_reason" | null => {
  const notLombaReason = notLombaReasonOf(postId, answer, openAnswer);
  if (notLombaReason !== null && notLombaReason !== "unreadable_reason") return notLombaReason;
  return collectionReasonOf(postId, answer) ?? notLombaReason;
};

// For an answer of a post that makes a draft. No line is told against open cabang of the first answer
// that show a prize and a way to register, and a line with no_prize is never told. A reason that
// cannot be read is told: only a second answer can hold one here, and no verdict waits on it.
const notLombaNotesOf = (answer: unknown, firstOpenAnswer: unknown): string[] => {
  if (cabangOfAnswer(firstOpenAnswer).some(holdsPrizeAndWayToRegister)) return [];
  const line = notLombaLineOf(answer);
  if (line === null) return [];
  const isForNoPrize = line !== "unreadable_reason" && line.reason === "no_prize";
  return isForNoPrize ? [] : [IGNORED_NOT_LOMBA_NOTE];
};

// For an answer whose collection line does not end the post.
const unprovenCollectionNotesOf = (answer: unknown): string[] => {
  const names = collectionNamesOf(answer) ?? [];
  return namesSeveralCompetitions(names) ? [UNPROVEN_COLLECTION_NOTE] : [];
};

const UNSAVABLE_CHARACTERS = /[\p{Cc}\p{Cs}]/gu;
const SPACE_RUN = /\s+/g;

// A text of an answer goes into a note the database saves, so it becomes one line that can be saved,
// no longer than a cabang title.
const noteTextOf = (text: string): string => {
  const oneLine = text.replace(UNSAVABLE_CHARACTERS, " ").replace(SPACE_RUN, " ").trim();
  return cutToWholeCharacters(oneLine, MAX_CATEGORY_TITLE_LENGTH);
};

// For an answer that makes a draft, which its one_school line did not end.
const oneSchoolNotesOf = (answer: unknown): string[] => {
  const school = oneSchoolTextOf(answer);
  return school === null ? [] : [oneSchoolNote(noteTextOf(school))];
};

// For an answer whose marks do not end the post.
const outsideListNotesOf = (answer: unknown): string[] =>
  namesImageOutsideList(answer) ? [UNPLACED_MARK_NOTE] : [];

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
type AnswerFindings = Pick<DraftReading, "markedPositions" | "answerNotes">;

type DraftValues = Pick<DraftReading, "answer" | "reading" | "withPosterDefaults">;

// The values of a draft that rest on the reading of its answer.
const draftValuesOf = (
  openReading: CheckedRepostReading,
  answer: unknown,
  postedAt: Date,
): DraftValues => {
  const reading = withPostDayAsRegistrationStart(openReading, answer, postedAt);
  const withPosterDefaults = withPosterValuesAsDefault(reading);
  return { answer, reading, withPosterDefaults };
};

// A verdict on a post the reader did not see in full is not final.
const sawEveryImage = ({ sentImages }: PostReading, post: JudgedPost): boolean =>
  sentImages.length >= post.imageCount;

// What the open cabang of the answer make of the post: a skip, a duplicate or a draft. A school_only
// skip is a verdict on the post, so it waits for every picture to be seen.
const verdictOfOpenCabang = async (
  read: PostReading,
  openCabang: OpenCabangReading,
  findings: AnswerFindings,
  { post, db, now }: Judging,
): Promise<PostVerdict> => {
  const values = draftValuesOf(openCabang.reading, openCabang.answer, post.timestamp);
  const { answer, withPosterDefaults } = values;
  const skipReason = skipReasonOf(withPosterDefaults, answer, now);
  if (skipReason === "school_only" && !sawEveryImage(read, post)) {
    return { kind: "unsettled", cause: "images_not_seen" };
  }
  if (skipReason !== null) {
    return { kind: "skipped", reason: skipReason, answer, proposal: withPosterDefaults };
  }

  const keys = keysOf(withPosterDefaults);
  const duplicate = findDuplicateMatch(keys, await loadDuplicateTargets(db), now);
  if (duplicate?.kind === "clear") {
    return { kind: "duplicate", keys, targetId: duplicate.targetId };
  }

  const possibleDuplicateOfId = duplicate === null ? null : duplicate.targetId;
  const draft = { ...values, ...findings, keys, possibleDuplicateOfId };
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
  const { post, now } = judging;
  const markedPositions = markedImagePositionsOf(read.answer, read.sentImages.length);
  logUnprovenWatermarkLines(post.id, read.answer);
  if (typeof markedPositions === "string") return { kind: markedPositions };

  const openCabang = readingOfOpenCabang(read, now);
  const reason = endingReasonOf(post.id, read.answer, openCabang.answer);
  if (reason === null) {
    const notLombaNotes = notLombaNotesOf(read.answer, openCabang.answer);
    const collectionNotes = unprovenCollectionNotesOf(read.answer);
    const schoolNotes = oneSchoolNotesOf(read.answer);
    const outsideNotes = outsideListNotesOf(read.answer);
    const answerNotes = [...notLombaNotes, ...collectionNotes, ...schoolNotes, ...outsideNotes];
    const findings = { markedPositions, answerNotes };
    return verdictOfOpenCabang(read, openCabang, findings, judging);
  }
  if (reason === "unreadable_reason") return { kind: "unsettled", cause: reason };
  if (!sawEveryImage(read, post)) return { kind: "unsettled", cause: "images_not_seen" };
  return { kind: "not_lomba", reason };
};

const nameKeyOf = (cabang: JsonObject): string => toMatchKey(textOf(cabang.competition_title));

const namesakesOf = (name: string, cabang: JsonObject[]): JsonObject[] =>
  cabang.filter((one) => nameKeyOf(one) === name);

// True when one name is empty or holds the other as whole words.
const canNameOneCabang = (name: string, otherName: string): boolean => {
  if (name === "" || otherName === "") return true;
  return containsMatchKey(name, otherName) || containsMatchKey(otherName, name);
};

// The cabang of the other answer that is this cabang of its own answer, or null. Two answers of one
// cabang each pair them unless their names speak against it. Else a name pairs two cabang only when
// it stands once in each answer.
const sameCabangOf = (
  cabang: JsonObject,
  ownCabang: JsonObject[],
  otherCabang: JsonObject[],
): JsonObject | null => {
  const name = nameKeyOf(cabang);
  if (ownCabang.length === 1 && otherCabang.length === 1) {
    const [only] = otherCabang;
    return only && canNameOneCabang(name, nameKeyOf(only)) ? only : null;
  }
  if (name === "" || namesakesOf(name, ownCabang).length !== 1) return null;
  const [match, ...otherMatches] = namesakesOf(name, otherCabang);
  return otherMatches.length === 0 ? (match ?? null) : null;
};

// A check on the fee, with the cabang of the answer it is on, or null for a check on no cabang.
type FeeCheck = { cabang: JsonObject | null; values: string[] };

const feeChecksOf = ({ answer, reading, yearReference }: PostReading): FeeCheck[] => {
  // The cabang of the reading, in the order a check counts them.
  const readingCabang = proposedCabangOf(cabangOfAnswer(answer), yearReference);
  const checks = reading.checks.filter((check) => check.field === "fee");
  return checks.map(({ cabangIndex, candidates }) => {
    const ofCabang = cabangIndex === null ? undefined : readingCabang[cabangIndex];
    const values = candidates.map((candidate) => candidate.value);
    return { cabang: ofCabang?.answerCabang ?? null, values };
  });
};

// The checks on this cabang and those on no cabang, or only the latter for null.
const feeChecksOn = (checks: FeeCheck[], cabang: JsonObject | null): FeeCheck[] =>
  checks.filter((check) => check.cabang === null || check.cabang === cabang);

// The cabang of the second answer whose price this cabang of the first can take, or null.
const priceSourceOf = (
  cabang: JsonObject,
  first: PostReading,
  second: PostReading,
): JsonObject | null => {
  const firstCabang = cabangOfAnswer(first.answer);
  const secondCabang = cabangOfAnswer(second.answer);
  const match = sameCabangOf(cabang, firstCabang, secondCabang);
  if (match === null || !isPriceReadInFull(match)) return null;
  // A check of either reading would leave the price empty.
  const checksOfFirst = feeChecksOn(feeChecksOf(first), cabang);
  const checksOfSecond = feeChecksOn(feeChecksOf(second), match);
  return checksOfFirst.length > 0 || checksOfSecond.length > 0 ? null : match;
};

const withPriceOf = (cabang: JsonObject, source: JsonObject): JsonObject => {
  const { fee_state, fee_waves } = source;
  const fee_basis = textOf(source.fee_basis) === "" ? cabang.fee_basis : source.fee_basis;
  return { ...cabang, fee_state, fee_waves, fee_basis };
};

type AnswerSource = { read: PostReading; draft: DraftReading };

type DraftWithPriceCounts = { draft: DraftReading; filled: number; notFilled: number };

// The draft of the first answer with each missing price the second answer read, and the number of
// open cabang that got one and that did not.
const withMissingPricesFrom = (
  first: AnswerSource,
  second: PostReading,
  postedAt: Date,
): DraftWithPriceCounts => {
  const { read, draft } = first;
  const openCabang = cabangOfAnswer(draft.answer);
  const missing = openCabang.filter(isPriceWithoutAmount);
  const sources = new Map(
    missing.flatMap((cabang) => {
      const source = priceSourceOf(cabang, read, second);
      return source === null ? [] : [[cabang, source] as const];
    }),
  );
  const counts = { filled: sources.size, notFilled: missing.length - sources.size };
  if (sources.size === 0) return { draft, ...counts };

  const cabang = openCabang.map((one) => {
    const source = sources.get(one);
    return source === undefined ? one : withPriceOf(one, source);
  });
  const answer = { ...(draft.answer as JsonObject), cabang };
  const reading = checkedReadingOfAnswer(answer, read.sentSources, read.yearReference);
  const values = draftValuesOf(reading, answer, postedAt);
  return { draft: { ...draft, ...values }, ...counts };
};

const noteCabangNameOf = (cabang: JsonObject, position: number): string => {
  const title = noteTextOf(textOf(cabang.competition_title));
  return cabangNameOf({ competition_title: title }, position);
};

// True when two cabang names are the same, or one holds the other as whole words.
const isKinName = (name: string, otherName: string): boolean =>
  name === otherName || containsMatchKey(name, otherName) || containsMatchKey(otherName, name);

const amountsUnderKinNameOf = (cabang: JsonObject, otherCabang: JsonObject[]): number[] => {
  const name = nameKeyOf(cabang);
  const kin = otherCabang.filter((one) => isKinName(name, nameKeyOf(one)));
  return kin.flatMap(priceAmountsOf);
};

// Each cabang of the second answer with an amount that the draft does not hold for it. A cabang that
// no cabang of the first answer pairs with is left out when all its amounts stand under a kin name.
const otherPricesOf = (
  first: AnswerSource,
  filled: DraftReading,
  second: PostReading,
): CabangPrice[] => {
  const firstCabang = cabangOfAnswer(first.read.answer);
  const openCabang = cabangOfAnswer(first.draft.answer);
  // The same cabang as openCabang, in the same order, with the prices filled.
  const draftCabang = cabangOfAnswer(filled.answer);
  const secondCabang = cabangOfAnswer(second.answer);
  return secondCabang.flatMap((cabang, position) => {
    const match = sameCabangOf(cabang, secondCabang, firstCabang);
    const draftPosition = match === null ? -1 : openCabang.indexOf(match);
    // A cabang of the first answer that is not in the draft has closed.
    if (match !== null && draftPosition === -1) return [];
    const heldAmounts =
      match === null
        ? amountsUnderKinNameOf(cabang, firstCabang)
        : priceAmountsOf(draftCabang[draftPosition] ?? {});
    const amounts = priceAmountsOf(cabang);
    const unheldAmounts = amounts.filter((amount) => !heldAmounts.includes(amount));
    if (unheldAmounts.length === 0) return [];
    const toldAmounts = match === null ? amounts : unheldAmounts;
    return [{ name: noteCabangNameOf(cabang, position), amounts: toldAmounts }];
  });
};

const otherPriceNotesOf = (
  first: AnswerSource,
  filled: DraftReading,
  second: PostReading,
): string[] => {
  const prices = otherPricesOf(first, filled, second);
  return prices.length === 0 ? [] : [otherPricesNote(prices)];
};

// A number that stands alone or before its basis. Every other value is told as the check holds it.
const PLAIN_AMOUNT = /^\d+(?= per (?:orang|tim)$|$)/;

const feeValueTextOf = (value: string): string => {
  const inRupiah = value.replace(PLAIN_AMOUNT, (amount) => rupiahOf(Number(amount)));
  return noteTextOf(inRupiah);
};

const feeValueTextsOf = ({ values }: FeeCheck): Set<string> => new Set(values.map(feeValueTextOf));

// The fee checks of the second reading that the first reading does not hold, without those of a
// cabang that has closed.
const differingFeesOf = (first: AnswerSource, second: PostReading): CabangFee[] => {
  const firstCabang = cabangOfAnswer(first.read.answer);
  const openCabang = cabangOfAnswer(first.draft.answer);
  const secondCabang = cabangOfAnswer(second.answer);
  const checksOfFirst = feeChecksOf(first.read);
  return feeChecksOf(second).flatMap((check) => {
    const { cabang } = check;
    const match = cabang === null ? null : sameCabangOf(cabang, secondCabang, firstCabang);
    if (match !== null && !openCabang.includes(match)) return [];
    const values = feeValueTextsOf(check);
    const isToldByFirst = feeChecksOn(checksOfFirst, match).some((earlier) =>
      isDeepStrictEqual(feeValueTextsOf(earlier), values),
    );
    if (isToldByFirst) return [];
    const name = cabang === null ? null : noteCabangNameOf(cabang, secondCabang.indexOf(cabang));
    return [{ name, values: [...values] }];
  });
};

const differingFeeNotesOf = (first: AnswerSource, second: PostReading): string[] => {
  const fees = differingFeesOf(first, second);
  return fees.length === 0 ? [] : [differingFeesNote(fees)];
};

// The number of an image names the same picture in both readings only when both saw the same ones.
const sawSameImages = (second: PostReading, first: PostReading): boolean =>
  second.sentImages.length === first.sentImages.length &&
  second.sentImages.every((image, position) => image === first.sentImages[position]);

const withAnswerNotes = (draft: DraftReading, notes: string[]): DraftReading => {
  const answerNotes = [...new Set([...draft.answerNotes, ...notes])];
  return { ...draft, answerNotes };
};

// The draft also leaves out what the second reading marked. When the marks of both would leave no
// picture, it keeps those of the first answer and tells staff. Staff are also told of a mark of the
// second reading that may name a picture the draft keeps.
const withMarksFrom = (
  draft: DraftReading,
  first: PostReading,
  second: PostReading,
): DraftReading => {
  if (!sawSameImages(second, first)) {
    if (!provesAnyMark(second.answer)) return draft;
    return withAnswerNotes(draft, [UNPLACED_MARK_NOTE]);
  }
  const imageCount = second.sentImages.length;
  const ofSecond = provenImagePositionsOf(second.answer, imageCount);
  const markedPositions = new Set([...draft.markedPositions, ...ofSecond]);
  const isEveryImageMarked = markedPositions.size > 0 && markedPositions.size === imageCount;
  if (isEveryImageMarked) return withAnswerNotes(draft, [EVERY_IMAGE_MARKED_NOTE]);

  const marked = { ...draft, markedPositions };
  const marksOfSecond = markedImagePositionsOf(second.answer, imageCount);
  if (marksOfSecond === "mark_without_image") {
    return withAnswerNotes(marked, [UNPLACED_MARK_NOTE]);
  }
  return withAnswerNotes(marked, outsideListNotesOf(second.answer));
};

// The note on one school is told once, from the first answer that gives it.
const secondOneSchoolNotesOf = (secondAnswer: unknown, firstAnswer: unknown): string[] =>
  oneSchoolNotesOf(firstAnswer).length > 0 ? [] : oneSchoolNotesOf(secondAnswer);

// The prices, marks and notes a second reading gives the draft of the first answer.
const withAdditionsFrom = (
  first: AnswerSource,
  second: PostReading,
  postedAt: Date,
): DraftWithPriceCounts => {
  const priced = withMissingPricesFrom(first, second, postedAt);
  const marked = withMarksFrom(priced.draft, first.read, second);
  const priceNotes = otherPriceNotesOf(first, priced.draft, second);
  const feeNotes = differingFeeNotesOf(first, second);
  const notLombaNotes = notLombaNotesOf(second.answer, first.draft.answer);
  const collectionNotes = unprovenCollectionNotesOf(second.answer);
  const schoolNotes = secondOneSchoolNotesOf(second.answer, first.read.answer);
  const verdictNotes = [...notLombaNotes, ...collectionNotes, ...schoolNotes];
  const notes = [...priceNotes, ...feeNotes, ...verdictNotes];
  const draft = withAnswerNotes(marked, notes);
  return { ...priced, draft };
};

// Never the message, which can print the values of a database statement.
const errorNameOrCodeOf = (error: unknown): string => {
  if (error instanceof RepostError) return error.code;
  const databaseCode = findPostgresDriverError(error)?.code;
  if (databaseCode !== undefined) return databaseCode;
  return error instanceof Error ? error.name : "unknown";
};

/**
 * The draft of the first answer with the missing prices, the marks and the notes a second reading
 * gives. readAgain is called, once, only when an open cabang of the first answer states a price
 * without an amount, and throws when no second reading is made. A second reading that fails in any
 * way leaves the draft as it was. Logs one line about the second reading.
 */
export const draftWithSecondReading = async (
  first: AnswerSource,
  readAgain: () => Promise<PostReading>,
  post: JudgedPost,
): Promise<DraftReading> => {
  if (!cabangOfAnswer(first.draft.answer).some(isPriceWithoutAmount)) return first.draft;
  try {
    const second = await readAgain();
    const { draft, filled, notFilled } = withAdditionsFrom(first, second, post.timestamp);
    const details = { postId: post.id, filled, notFilled };
    logger.info("instagram.worker.second_reading_prices", details);
    return draft;
  } catch (error) {
    const details = { postId: post.id, error: errorNameOrCodeOf(error) };
    logger.warn("instagram.worker.second_reading_failed", details);
    return first.draft;
  }
};
