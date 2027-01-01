import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-post-checks");

import { formatWibDateStamp } from "@/lib/dates/date-format";
import { toMatchKey } from "@/server/instagram-worker/instagram-match-key";
import { acceptedLinkOf, isBody } from "@/server/reposts/repost-body-readers";
import {
  closeInstantOf,
  latestCategoryClose,
  type RepostCabangInput,
} from "@/server/reposts/repost-category-fields";
import type { RepostInput } from "@/server/reposts/repost-fields";
import {
  cabangIndexOf,
  type CheckedRepostReading,
  type JudgedStage,
  type ReadingCheck,
} from "@/server/reposts/repost-reading-checks";
import {
  objectsOf,
  openingDateForClose,
  positiveIntegerOf,
  textOf,
  tidyText,
  withDotsForHostStars,
  withWebScheme,
  type JsonObject,
} from "@/server/reposts/repost-reading-proposal";
import { withoutInvisibleCharacters } from "@/server/reposts/repost-printed-links";
import { stageKeyOf } from "@/server/reposts/repost-reading-stages";
import type { RepostStageInput } from "@/server/reposts/repost-stages";
import { isCalendarDate } from "@/server/reposts/repost-wib";

export type PostSkipReason = "no_title" | "closed";

export const isClosedBefore = (category: RepostCabangInput, now: Date): boolean => {
  if (category.registrationEnd === null) return false;
  return closeInstantOf(category.registrationEnd).getTime() < now.getTime();
};

/** Why a post makes no draft, or null. */
export const skipReasonOf = (proposal: RepostInput, now: Date): PostSkipReason | null => {
  if (toMatchKey(proposal.title ?? "") === "") return "no_title";
  const cabang = proposal.categories ?? [];
  if (cabang.length === 0) return null;
  if (cabang.every((category) => isClosedBefore(category, now))) return "closed";
  return null;
};

const posterValueOf = (check: ReadingCheck): string | null => {
  if (check.reason !== "sources_differ") return null;
  const candidate = check.candidates.find((entry) => entry.source === "poster");
  return candidate === undefined ? null : candidate.value;
};

const isAboutCabang = (check: ReadingCheck, index: number): boolean =>
  check.cabangIndex === null || check.cabangIndex === index;

const withCabangValues = (
  proposal: RepostInput,
  check: ReadingCheck,
  values: Partial<RepostCabangInput>,
): RepostInput => {
  const cabang = proposal.categories ?? [];
  const categories = cabang.map((category, index) =>
    isAboutCabang(check, index) ? { ...category, ...values } : category,
  );
  return { ...proposal, categories };
};

const POSTER_DATE_FIELDS = {
  registration_open: "registrationStartDate",
  result_date: "resultAnnouncementDate",
} as const;

const POSTER_CABANG_DATE_FIELDS = {
  registration_close: "registrationEnd",
  submission_deadline: "submissionDeadline",
} as const;

const POSTER_LINK_FIELDS = {
  registration_link: "registrationUrl",
} as const;

const withPosterValueOf = (proposal: RepostInput, check: ReadingCheck): RepostInput => {
  const value = posterValueOf(check);
  if (value === null) return proposal;
  if (check.field in POSTER_DATE_FIELDS) {
    if (!isCalendarDate(value)) return proposal;
    const key = POSTER_DATE_FIELDS[check.field as keyof typeof POSTER_DATE_FIELDS];
    return withCabangValues(proposal, check, { [key]: value });
  }
  if (check.field in POSTER_CABANG_DATE_FIELDS) {
    if (!isCalendarDate(value)) return proposal;
    const key = POSTER_CABANG_DATE_FIELDS[check.field as keyof typeof POSTER_CABANG_DATE_FIELDS];
    return withCabangValues(proposal, check, { [key]: { date: value, time: null } });
  }
  if (check.field in POSTER_LINK_FIELDS) {
    const key = POSTER_LINK_FIELDS[check.field as keyof typeof POSTER_LINK_FIELDS];
    // A poster is a third party's print, so its link passes the check a link typed by staff passes.
    const address = withDotsForHostStars(withWebScheme(value));
    const link = acceptedLinkOf(address);
    if (link === null) return proposal;
    return withCabangValues(proposal, check, { [key]: link });
  }
  return proposal;
};

const isOpeningChecked = (checks: readonly ReadingCheck[], index: number): boolean =>
  checks.some((check) => check.field === "registration_open" && isAboutCabang(check, index));

// An opening date without a printed year belongs to the year its close gives it, so it is judged
// against the close the draft takes. A checked opening date was judged in its check line.
const withOpeningsJudgedAgainstDraftClose = (
  input: RepostInput,
  { checks, yearlessOpenings }: CheckedRepostReading,
): RepostInput => {
  if (input.categories === undefined) return input;
  const categories = input.categories.map((category, index) => {
    const completed = yearlessOpenings?.[index];
    const close = category.registrationEnd;
    if (!completed || !close || isOpeningChecked(checks, index)) return category;
    const registrationStartDate = openingDateForClose(completed, null, close.date);
    return { ...category, registrationStartDate };
  });
  return { ...input, categories };
};

type StageEnd = "first" | "last";

// The end of a stage a differ line disputes, or null when its values do not say which. A stage of
// one day has one end.
const disputedEndOf = (
  { startDate, endDate }: RepostStageInput,
  { candidates }: ReadingCheck,
): StageEnd | null => {
  if (endDate === null) return "first";
  const values = candidates.map((candidate) => candidate.value);
  const holdsFirstDay = values.includes(startDate);
  if (holdsFirstDay === values.includes(endDate)) return null;
  return holdsFirstDay ? "first" : "last";
};

// The stage with the poster's day at each disputed end, or null when the poster settles no such
// stage.
const stageWithPosterDays = ({ stage, checks }: JudgedStage): RepostStageInput | null => {
  if (checks.length === 0) return stage;
  const posterDays = new Map<StageEnd, string>();
  for (const check of checks) {
    const day = posterValueOf(check);
    const end = disputedEndOf(stage, check);
    if (day === null || !isCalendarDate(day) || end === null) return null;
    if ((posterDays.get(end) ?? day) !== day) return null;
    posterDays.set(end, day);
  }
  const startDate = posterDays.get("first") ?? stage.startDate;
  const lastDay = posterDays.get("last") ?? stage.endDate;
  if (lastDay !== null && lastDay < startDate) return null;
  return { ...stage, startDate, endDate: lastDay === startDate ? null : lastDay };
};

// A disputed stage goes back in its place when the poster settles it, and stays out otherwise.
const withPosterStageDays = (
  input: RepostInput,
  { judgedStages = [] }: CheckedRepostReading,
): RepostInput => {
  if (judgedStages.every(({ checks }) => checks.length === 0)) return input;
  const settled = judgedStages.flatMap((judged) => stageWithPosterDays(judged) ?? []);
  const rows = new Map(settled.map((stage) => [stageKeyOf(stage), stage]));
  return rows.size > 0 ? { ...input, stages: [...rows.values()] } : input;
};

/**
 * A copy of the reading's proposal where a date or link the poster and another source disagreed on
 * takes the poster's value. A value goes back to the cabang its check belongs to, or to every cabang
 * when the check names none, and a day of a stage goes back to that stage. Every other checked value
 * stays left out. An opening date nobody disputes and printed without a year is judged against the
 * close of the copy. The reading is not changed.
 */
export const withPosterValuesAsDefault = (reading: CheckedRepostReading): RepostInput => {
  const withCabangValuesOfPoster = reading.checks.reduce(withPosterValueOf, {
    ...reading.proposal,
  });
  const withPosterValues = withPosterStageDays(withCabangValuesOfPoster, reading);
  return withOpeningsJudgedAgainstDraftClose(withPosterValues, reading);
};

export const latestCloseOf = (proposal: RepostInput): Date | null =>
  latestCategoryClose(proposal.categories ?? [])?.at ?? null;

const OPEN_NOW_LINE_KIND = "open_now";

/** The cabang name of an open_now line, "" when it names none, or null for every other line. */
export const openNowCabangNameOf = (line: unknown): string | null => {
  if (typeof line !== "string") return null;
  const parts = line.split("|");
  const kind = (parts[0] ?? "").trim().toLowerCase();
  if (!kind.startsWith(OPEN_NOW_LINE_KIND)) return null;
  return tidyText(parts[2] ?? "");
};

// The positions of the cabang the open_now lines of the answer speak of.
const openNowPositionsOf = (answer: unknown, titles: readonly string[]): Set<number> => {
  if (!isBody(answer) || !Array.isArray(answer.reading_checks)) return new Set();
  const names = answer.reading_checks
    .map(openNowCabangNameOf)
    .filter((name): name is string => name !== null);
  const positions = names.flatMap((name) => {
    const position = cabangIndexOf(titles, name);
    return position === null ? titles.map((_, index) => index) : [position];
  });
  return new Set(positions);
};

const NOT_LOMBA_LINE_KIND = "not_lomba";
const NOT_LOMBA_REASONS = ["no_entry", "not_judged", "no_winners", "no_prize"] as const;

export type NotLombaReason = (typeof NOT_LOMBA_REASONS)[number];
export type NotLombaLine = { reason: NotLombaReason } | "unreadable_reason";

const isNotLombaReason = (text: string): text is NotLombaReason =>
  (NOT_LOMBA_REASONS as readonly string[]).includes(text);

// The text after the third bar of a line of this kind about the whole post, or null for every other
// item. A line that names a cabang is not about the whole post.
const postWideTextOf = (item: unknown, lineKind: string): string | null => {
  if (typeof item !== "string") return null;
  const parts = item.split("|");
  if (parts.length < 4) return null;
  const kind = (parts[0] ?? "").trim().toLowerCase();
  const cabang = (parts[2] ?? "").trim();
  if (kind !== lineKind || cabang !== "") return null;
  return parts.slice(3).join("|").trim();
};

const firstPostWideTextOf = (answer: unknown, lineKind: string): string | null => {
  if (!isBody(answer) || !Array.isArray(answer.reading_checks)) return null;
  const texts = answer.reading_checks.map((item) => postWideTextOf(item, lineKind));
  return texts.find((text): text is string => text !== null) ?? null;
};

const START_MARKS = /^[^\p{L}\p{N}]+/u;
// The lookbehind lets a match start only where a run of marks starts, so a long run is read once.
const END_MARKS = /(?<![^\p{L}\p{N}])[^\p{L}\p{N}]+$/u;

const ONE_SCHOOL_LINE_KIND = "one_school";
const LETTER = /\p{L}/u;
// What an answer writes where the lomba is not for one school.
const PLAIN_NOES = new Set([
  "none",
  "no",
  "null",
  "n/a",
  "n / a",
  "kosong",
  "false",
  "tidak",
  "tidak ada",
  "tidak disebutkan",
  "bukan satu sekolah",
  "not stated",
  "nama sekolah",
  "name of the school",
]);

const isPlainNo = (text: string): boolean => {
  const tidiedText = tidyText(withoutInvisibleCharacters(text));
  const bareText = tidiedText.replace(START_MARKS, "").replace(END_MARKS, "");
  return PLAIN_NOES.has(bareText);
};

// The text behind the third bar of a one_school line, "" for a line with fewer bars, or null for
// every other item. The cabang slot is never read as the name of a school.
const oneSchoolLineTextOf = (item: unknown): string | null => {
  if (typeof item !== "string") return null;
  const parts = item.split("|");
  const kind = (parts[0] ?? "").trim().toLowerCase();
  if (kind !== ONE_SCHOOL_LINE_KIND) return null;
  return parts.slice(3).join("|").trim();
};

/** A lomba for the pupils of one school. name is null when the answer gives none. */
export type OneSchool = { name: string | null };

/**
 * What the answer's one_school lines say, leaving out each plain no: one school with the first name
 * a line gives, or null when no line is left.
 */
export const oneSchoolOf = (answer: unknown): OneSchool | null => {
  if (!isBody(answer) || !Array.isArray(answer.reading_checks)) return null;
  const lineTexts = answer.reading_checks.map(oneSchoolLineTextOf);
  const yesTexts = lineTexts.filter((text): text is string => text !== null && !isPlainNo(text));
  if (yesTexts.length === 0) return null;
  const name = yesTexts.find((text) => LETTER.test(text));
  return { name: name ?? null };
};

/** What the answer's not_lomba line for the whole post says, or null when it holds none. */
export const notLombaLineOf = (answer: unknown): NotLombaLine | null => {
  const text = firstPostWideTextOf(answer, NOT_LOMBA_LINE_KIND);
  if (text === null) return null;
  const reasonText = text.toLowerCase();
  return isNotLombaReason(reasonText) ? { reason: reasonText } : "unreadable_reason";
};

const COLLECTION_LINE_KIND = "collection";

/** The competition names of the answer's collection line, or null when it holds no such line. */
export const collectionNamesOf = (answer: unknown): string[] | null => {
  const text = firstPostWideTextOf(answer, COLLECTION_LINE_KIND);
  if (text === null) return null;
  return text
    .split(";")
    .map((name) => name.trim())
    .filter((name) => name !== "");
};

// The titles of the row of what every participant receives. Any other word behind the one for a
// participant, as in "peserta terbaik", speaks of a winner.
const PARTICIPANT_ROW_TITLE =
  /^(?:untuk )?(?:(?:semua|seluruh|setiap|all) )?(?:peserta|pendaftar|partisipan|participants?)(?: (?:webinar|seminar|workshop|pelatihan|lomba|kegiatan|acara|esai|gratis)){0,2}$/;
// The titles of a row of benefits, which is read as the row of every participant.
const BENEFIT_ROW_TITLE = /^(?:fasilitas|benefits?|keuntungan)$/;
// A word for money, a trophy or a winner, also with an ending, as in "uangnya". "rp", "jt", "idr"
// and "usd" take no ending and may touch their amount.
const MONEY_TROPHY_OR_WINNER =
  /\$|(?<!\p{L})(?:(?:rp|jt|idr|usd)(?!\p{L})|rupiah|uang|juta|dana|tunai|cash|hadiah|trofi|tropi|troph(?:y|ies)|piala|plakat|medal|juara|pemenang|winner)/iu;

// A short amount, an amount with dots between its thousands, or another word for what a winner gets.
const SHORT_AMOUNT_OR_AWARD =
  /\d{2,}\s?k(?![\p{L}\p{N}])|\d{1,3}(?:\.\d{3})+(?!\d)|(?<!\p{L})(?:(?:rb|ribu|gold|silver|bronze)(?!\p{L})|prize pool|berhadiah|beasiswa penuh)/iu;
// "terbaik" and "best" speak of a winner only beside who or what can be the best.
const WHO_OR_WHAT_CAN_BE_BEST =
  "(?:peserta|tim|karya|paper|presenter|speaker|design|photo|essay|presentation)";
// A lesson also names these in front of "terbaik", as in "membuat video terbaik".
const WORK_OF_A_LESSON = "(?:puisi|video|naskah|desain|foto|esai|cerpen|poster)";
const PUBLISHED_OR_REWARDED =
  "(?:dibukukan|diterbitkan|dipublikasikan|dipamerkan|mendapat|mendapatkan|memperoleh)";
// A work can also be promised that, as in "akan dibukukan".
const PROMISE_WORD = "(?:akan|berhak|berkesempatan)";
const BEST_OF_AN_ENTRY = new RegExp(
  "(?<!\\p{L})(?:" +
    `${WHO_OR_WHAT_CAN_BE_BEST} (?:terbaik|best)` +
    `|(?:terbaik|best) (?:${WHO_OR_WHAT_CAN_BE_BEST}|${WORK_OF_A_LESSON})` +
    `|${WORK_OF_A_LESSON} best` +
    `|(?<=\\d )${WORK_OF_A_LESSON} terbaik` +
    `|${WORK_OF_A_LESSON} terbaik(?=(?: ${PROMISE_WORD})? ${PUBLISHED_OR_REWARDED}(?!\\p{L}))` +
    ")(?!\\p{L})",
  "iu",
);
// An amount in front of the word for a person, with the word behind that one which says which of
// them, if any.
const AMOUNT_OF_PEOPLE =
  /(\d[\d.]*)\s?(rb|ribu|k|jt|juta)?\+? (?=(?:peserta|orang)(?!\p{L})(?: (tercepat|terbaik|terpilih|pertama|beruntung)(?!\p{L}))?)/giu;
const UNIT_VALUES: Record<string, number> = {
  rb: 1_000,
  ribu: 1_000,
  k: 1_000,
  jt: 1_000_000,
  juta: 1_000_000,
};
// The first or the chosen people are also counted, so a smaller amount in front of them is one.
const SMALLEST_AMOUNT_FOR_CHOSEN_PEOPLE = 10_000;
// An amount written behind the word for a fee, or a range of amounts, is what a person pays. Behind
// the word for a voucher or a discount it is what a person gets.
const FEE_WITH_AMOUNT =
  /(?<!(?:voucher|potongan|diskon) ?(?:(?:biaya|htm|tiket|kontribusi|registrasi|pendaftaran) ?)*)(?<!\p{L})(?:(?:biaya|htm|tiket|kontribusi|registrasi|pendaftaran) ?)+:? ?(?:hanya )?\d[\d.]* ?(?:rb|ribu|k)?(?!\p{L})(?: ?(?:[-\u2013~]|sampai|hingga) ?\d[\d.]* ?(?:rb|ribu|k)?(?!\p{L}))?/giu;

// A longer reward is judged on its start, which bounds the work on it.
const JUDGED_REWARD_LENGTH = 300;

// An amount in front of the word for a person counts people, unless it is what the fastest, best,
// lucky, first or chosen of them get.
const isCountOfPeople = (digits: string, unit = "", which = ""): boolean => {
  if (which === "") return true;
  if (!/^(?:pertama|terpilih)$/i.test(which)) return false;
  const amount = Number(digits.replaceAll(".", "")) * (UNIT_VALUES[unit.toLowerCase()] ?? 1);
  return amount < SMALLEST_AMOUNT_FOR_CHOSEN_PEOPLE;
};

const withoutCountsOfPeople = (text: string): string =>
  text.replace(AMOUNT_OF_PEOPLE, (found, digits: string, unit?: string, which?: string) =>
    isCountOfPeople(digits, unit, which) ? "" : found,
  );

const namesMoneyOrAward = (reward: string): boolean => {
  const judged = reward.replace(/\s+/g, " ").slice(0, JUDGED_REWARD_LENGTH);
  const withoutCounts = withoutCountsOfPeople(judged);
  if (MONEY_TROPHY_OR_WINNER.test(withoutCounts)) return true;
  if (BEST_OF_AN_ENTRY.test(withoutCounts)) return true;
  const withoutFee = withoutCounts.replace(FEE_WITH_AMOUNT, " ");
  return SHORT_AMOUNT_OR_AWARD.test(withoutFee);
};

// A row of either title can also list what a winner gets, so its reward is looked at.
const isParticipantRow = (title: string, reward: string): boolean => {
  if (namesMoneyOrAward(reward)) return false;
  const bareTitle = tidyText(title).replace(END_MARKS, "");
  return PARTICIPANT_ROW_TITLE.test(bareTitle) || BENEFIT_ROW_TITLE.test(bareTitle);
};

/** True for a prize row that names a reward and is not the row of what every participant gets. */
export const isPrizeForWinners = (title: string, reward: string): boolean =>
  reward !== "" && !isParticipantRow(title, reward);

const isPriceStated = (cabang: JsonObject): boolean => textOf(cabang.fee_state) === "stated";

/** True for a cabang of the answer that says a price is stated and gives no amount. */
export const isPriceWithoutAmount = (cabang: JsonObject): boolean => {
  if (!isPriceStated(cabang)) return false;
  return !objectsOf(cabang.fee_waves).some((wave) => Number.isInteger(wave.amount_idr));
};

/**
 * True for a cabang of the answer that says a price is stated and has at least one price, each with
 * a whole amount above 0.
 */
export const isPriceReadInFull = (cabang: JsonObject): boolean => {
  if (!isPriceStated(cabang)) return false;
  const waves = objectsOf(cabang.fee_waves);
  return waves.length > 0 && waves.every((wave) => positiveIntegerOf(wave.amount_idr) !== null);
};

/** The different whole amounts above 0 among the prices of a cabang of the answer. */
export const priceAmountsOf = (cabang: JsonObject): number[] => {
  const amounts = objectsOf(cabang.fee_waves).flatMap(
    (wave) => positiveIntegerOf(wave.amount_idr) ?? [],
  );
  return [...new Set(amounts)];
};

const isAfterOwnClose = (wibDate: string, category: RepostCabangInput): boolean => {
  if (category.registrationEnd === null) return false;
  return wibDate > category.registrationEnd.date;
};

const mayStartOn = (
  wibDate: string,
  category: RepostCabangInput,
  index: number,
  checks: readonly ReadingCheck[],
): boolean => {
  if (category.registrationStartDate) return false;
  if (isOpeningChecked(checks, index)) return false;
  return !isAfterOwnClose(wibDate, category);
};

/**
 * A copy of the reading where the registration of each cabang an open_now line speaks of starts on
 * the day the post was published. A cabang keeps its values when it holds a start, a check stands on
 * its start or that day is after its close. The reading itself is returned when nothing is filled.
 */
export const withPostDayAsRegistrationStart = (
  reading: CheckedRepostReading,
  answer: unknown,
  postedAt: Date,
): CheckedRepostReading => {
  const cabang = reading.proposal.categories ?? [];
  const titles = cabang.map((category) => category.title);
  const openPositions = openNowPositionsOf(answer, titles);
  const postDay = formatWibDateStamp(postedAt);
  const filledPositions = new Set(
    [...openPositions].filter((index) => {
      const category = cabang[index];
      return category !== undefined && mayStartOn(postDay, category, index, reading.checks);
    }),
  );
  if (filledPositions.size === 0) return reading;
  const categories = cabang.map((category, index) =>
    filledPositions.has(index) ? { ...category, registrationStartDate: postDay } : category,
  );
  return { ...reading, proposal: { ...reading.proposal, categories } };
};
