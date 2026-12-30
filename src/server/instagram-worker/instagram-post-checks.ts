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
  type ReadingCheck,
} from "@/server/reposts/repost-reading-checks";
import {
  objectsOf,
  openingDateForClose,
  positiveIntegerOf,
  textOf,
  tidyText,
  withWebScheme,
  type JsonObject,
} from "@/server/reposts/repost-reading-proposal";
import { withoutInvisibleCharacters } from "@/server/reposts/repost-printed-links";
import { isCalendarDate } from "@/server/reposts/repost-wib";

export type PostSkipReason = "no_title" | "closed" | "school_only";

export const isClosedBefore = (category: RepostCabangInput, now: Date): boolean => {
  if (category.registrationEnd === null) return false;
  return closeInstantOf(category.registrationEnd).getTime() < now.getTime();
};

const isForSchoolsOnly = (category: RepostCabangInput): boolean => {
  if (category.audience.length === 0) return false;
  return !category.audience.includes("umum") && !category.audience.includes("mahasiswa");
};

/**
 * Why a post makes no draft, or null. A post whose cabang are all for pupils is skipped only when
 * the answer also names the one school it is for, so a cabang that states no audience keeps the
 * post.
 */
export const skipReasonOf = (
  proposal: RepostInput,
  answer: unknown,
  now: Date,
): PostSkipReason | null => {
  if (toMatchKey(proposal.title ?? "") === "") return "no_title";
  const cabang = proposal.categories ?? [];
  if (cabang.length === 0) return null;
  if (cabang.every((category) => isClosedBefore(category, now))) return "closed";
  if (cabang.every(isForSchoolsOnly) && namesOneSchool(answer)) return "school_only";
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
  event_start: "eventStartDate",
  event_end: "eventEndDate",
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
    const link = acceptedLinkOf(withWebScheme(value));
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

/**
 * A copy of the reading's proposal where a date or link the poster and another source disagreed on
 * takes the poster's value. A value goes back to the cabang its check belongs to, or to every cabang
 * when the check names none. Every other checked value stays left out. An opening date nobody
 * disputes and printed without a year is judged against the close of the copy. The reading is not
 * changed.
 */
export const withPosterValuesAsDefault = (reading: CheckedRepostReading): RepostInput => {
  const withPosterValues = reading.checks.reduce(withPosterValueOf, { ...reading.proposal });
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

const postWideTextsOf = (answer: unknown, lineKind: string): string[] => {
  if (!isBody(answer) || !Array.isArray(answer.reading_checks)) return [];
  const texts = answer.reading_checks.map((item) => postWideTextOf(item, lineKind));
  return texts.filter((text): text is string => text !== null);
};

const firstPostWideTextOf = (answer: unknown, lineKind: string): string | null =>
  postWideTextsOf(answer, lineKind)[0] ?? null;

const ONE_SCHOOL_LINE_KIND = "one_school";

const SCHOOL_KINDS = [
  "sd",
  "sdn",
  "sdit",
  "sdk",
  "mi",
  "min",
  "smp",
  "smpn",
  "smpit",
  "smpk",
  "smps",
  "mts",
  "mtsn",
  "sma",
  "sman",
  "smait",
  "smak",
  "smas",
  "smk",
  "smkn",
  "ma",
  "man",
  "slb",
  "tk",
  "sekolah",
  "madrasah",
  "pesantren",
  "school",
];
const SCHOOL_KIND_WORDS = new Set(SCHOOL_KINDS);
// The start of a text about one school: a kind of school, at most one of negeri and swasta, and the
// number of the school, which may stand in the same word as the kind, as in "sman1".
const NUMBERED_SCHOOL_START = new RegExp(
  `^(?:${SCHOOL_KINDS.join("|")})(?:(?: (?:negeri|swasta))? )?\\d{1,3}(?![^ ])`,
);
// A list sign, a plus or a dash, which joins schools or stands behind "se".
const SEVERAL_SCHOOLS_SIGN = /[;,/&+]|\p{Pd}/u;
// Words that join several schools, speak of a group, or stand where a name was not filled in.
const WORDS_AGAINST_ONE_SCHOOL = new Set([
  "se",
  "dan",
  "and",
  "atau",
  "or",
  "sederajat",
  "setara",
  "kelas",
  "semua",
  "seluruh",
  "setiap",
  "antar",
  "tingkat",
  "siswa",
  "pelajar",
  "nama",
  "name",
]);
const DIGIT = /\p{N}/u;
const LETTER = /\p{L}/u;

// The form a school text is judged in: without unseen characters, in lower case and as words.
const schoolMatchKeyOf = (text: string): string => toMatchKey(withoutInvisibleCharacters(text));

// What an answer writes where it names no school.
const NO_SCHOOL_KEYS = new Set(
  ["none", "no", "null", "n/a", "tidak ada", "nama sekolah", "name of the school"].map(toMatchKey),
);

// True for a word behind the number of a school that can make the text speak of a second school.
const speaksOfAnotherSchool = (word: string): boolean =>
  DIGIT.test(word) || SCHOOL_KIND_WORDS.has(word) || WORDS_AGAINST_ONE_SCHOOL.has(word);

// True when the text starts with a kind of school and its number, and nothing speaks of more than
// one school.
const provesOneSchool = (text: string): boolean => {
  const visibleText = withoutInvisibleCharacters(text);
  if (SEVERAL_SCHOOLS_SIGN.test(visibleText)) return false;
  const matchKey = schoolMatchKeyOf(text);
  const numberedStart = NUMBERED_SCHOOL_START.exec(matchKey)?.[0];
  if (numberedStart === undefined) return false;
  const furtherWords = matchKey.slice(numberedStart.length).split(" ");
  return !furtherWords.some(speaksOfAnotherSchool);
};

// True when the answer holds exactly one one_school line for the whole post with a text, and that
// text proves one school.
const namesOneSchool = (answer: unknown): boolean => {
  const lineTexts = postWideTextsOf(answer, ONE_SCHOOL_LINE_KIND);
  const [text, ...otherTexts] = lineTexts.filter((lineText) => lineText !== "");
  return text !== undefined && otherTexts.length === 0 && provesOneSchool(text);
};

const namesSomeSchool = (text: string): boolean =>
  LETTER.test(withoutInvisibleCharacters(text)) && !NO_SCHOOL_KEYS.has(schoolMatchKeyOf(text));

// The school a one_school line gives, behind its third bar or else in its cabang slot, or null when
// neither text names one.
const schoolTextOfLine = (item: unknown): string | null => {
  if (typeof item !== "string") return null;
  const parts = item.split("|");
  const kind = (parts[0] ?? "").trim().toLowerCase();
  if (kind !== ONE_SCHOOL_LINE_KIND) return null;
  const texts = [parts.slice(3).join("|"), parts[2] ?? ""].map((text) => text.trim());
  return texts.find(namesSomeSchool) ?? null;
};

/** The school the first one_school line that names one gives, or null. */
export const oneSchoolTextOf = (answer: unknown): string | null => {
  if (!isBody(answer) || !Array.isArray(answer.reading_checks)) return null;
  const texts = answer.reading_checks.map(schoolTextOfLine);
  return texts.find((text): text is string => text !== null) ?? null;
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
// A row of this title can also list what a winner gets.
const BENEFIT_ROW_TITLE = /^(?:fasilitas|benefits?|keuntungan)$/;
// A word for money or a trophy, also with an ending, as in "uangnya". "rp" may touch its amount.
const MONEY_OR_TROPHY = /(?<!\p{L})(?:rp(?!\p{L})|rupiah|uang|juta|trofi|trophy|piala|medal)/iu;
// The lookbehind lets a match start only where a run of marks starts, so a long run is read once.
const TITLE_END_MARKS = /(?<![^\p{L}\p{N}])[^\p{L}\p{N}]+$/u;

const isParticipantRow = (title: string, reward: string): boolean => {
  const bareTitle = tidyText(title).replace(TITLE_END_MARKS, "");
  if (PARTICIPANT_ROW_TITLE.test(bareTitle)) return true;
  return BENEFIT_ROW_TITLE.test(bareTitle) && !MONEY_OR_TROPHY.test(reward);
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
