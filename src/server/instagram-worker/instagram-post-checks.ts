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

const firstPostWideTextOf = (answer: unknown, lineKind: string): string | null => {
  if (!isBody(answer) || !Array.isArray(answer.reading_checks)) return null;
  const texts = answer.reading_checks.map((item) => postWideTextOf(item, lineKind));
  return texts.find((text): text is string => text !== null) ?? null;
};

const ONE_SCHOOL_LINE_KIND = "one_school";

const SCHOOL_KIND_WORDS = new Set([
  "sd",
  "sdn",
  "sdit",
  "mi",
  "min",
  "smp",
  "smpn",
  "smpit",
  "mts",
  "mtsn",
  "sma",
  "sman",
  "smait",
  "smk",
  "smkn",
  "ma",
  "man",
  "sekolah",
  "madrasah",
  "pesantren",
  "school",
]);
// A kind of school written together with the number of the school, as in "sman1".
const NUMBERED_SCHOOL_KIND = /^(?:sdn|smpn|sman|smkn|mtsn|min|man)\d+$/;
const SCHOOL_LIST_SIGN = /[;,/&]/;
// "se-" before a place or a level means every school of it.
const GROUP_PREFIX = /(?<![\p{L}\p{N}])se\p{Pd}/u;
// Words that join several schools, speak of a group or of a place, or stand where a name was not
// filled in.
const WORDS_AGAINST_ONE_SCHOOL = new Set([
  "di",
  "in",
  "se",
  "kota",
  "kabupaten",
  "kecamatan",
  "provinsi",
  "wilayah",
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
// Words that say what sort of school it is and name none.
const SCHOOL_SORT_WORDS = new Set(["negeri", "swasta", "umum", "kejuruan"]);
// A state or a private school, written out or inside the kind of school, as in "sman". Many schools
// of a place are one, so without a number it names none of them.
const STATE_OR_PRIVATE_WORD = /^(?:negeri|swasta|(?:sdn|smpn|sman|smkn|mtsn|min|man)\d*)$/;
const DIGIT = /\p{N}/u;

const PROVINCE_NAMES = [
  "aceh",
  "sumatera utara",
  "sumatera barat",
  "riau",
  "kepulauan riau",
  "jambi",
  "sumatera selatan",
  "bangka belitung",
  "kepulauan bangka belitung",
  "bengkulu",
  "lampung",
  "jakarta",
  "dki jakarta",
  "jawa barat",
  "banten",
  "jawa tengah",
  "yogyakarta",
  "daerah istimewa yogyakarta",
  "jawa timur",
  "bali",
  "nusa tenggara barat",
  "nusa tenggara timur",
  "kalimantan barat",
  "kalimantan tengah",
  "kalimantan selatan",
  "kalimantan timur",
  "kalimantan utara",
  "sulawesi utara",
  "gorontalo",
  "sulawesi tengah",
  "sulawesi barat",
  "sulawesi selatan",
  "sulawesi tenggara",
  "maluku",
  "maluku utara",
  "papua",
  "papua barat",
  "papua selatan",
  "papua tengah",
  "papua pegunungan",
  "papua barat daya",
];
// The longer names come first, so "papua barat daya" is not read as "papua" and two further words.
const PROVINCE_NAMES_LONGEST_FIRST = [...PROVINCE_NAMES].sort(
  (name, otherName) => otherName.length - name.length,
);
const PROVINCE_NAME_IN_WORDS = new RegExp(
  `(?<![^ ])(?:${PROVINCE_NAMES_LONGEST_FIRST.join("|")})(?![^ ])`,
  "g",
);

const isSchoolKindWord = (word: string): boolean =>
  SCHOOL_KIND_WORDS.has(word) || NUMBERED_SCHOOL_KIND.test(word);

// The form a school text is judged in: without unseen characters and in lower case.
const comparableSchoolTextOf = (text: string): string =>
  withoutInvisibleCharacters(text).toLowerCase();

const wordsOfSchoolText = (text: string): string[] =>
  toMatchKey(comparableSchoolTextOf(text)).split(" ");

const holdsSchoolKind = (text: string): boolean => wordsOfSchoolText(text).some(isSchoolKindWord);

// True when a further word or number is more than the sort of the school or a province.
const namesMoreThanSortAndProvince = (furtherWords: string[]): boolean => {
  const textWithoutProvinces = furtherWords.join(" ").replace(PROVINCE_NAME_IN_WORDS, "");
  const remainingWords = textWithoutProvinces.split(" ").filter((word) => word !== "");
  return remainingWords.some((word) => !SCHOOL_SORT_WORDS.has(word));
};

// A kind of school alone names no school, also with a number inside it. Beside a further word that
// number counts as any other does.
const namesSchoolByNumberOrName = (words: string[]): boolean => {
  const furtherWords = words.filter((word) => !isSchoolKindWord(word));
  if (furtherWords.length === 0) return false;
  const holdsNumberedKind = words.some((word) => NUMBERED_SCHOOL_KIND.test(word));
  return holdsNumberedKind || namesMoreThanSortAndProvince(furtherWords);
};

const isStateOrPrivateWithoutNumber = (words: string[]): boolean =>
  words.some((word) => STATE_OR_PRIVATE_WORD.test(word)) && !words.some((word) => DIGIT.test(word));

// True when the text holds a kind of school and a number or a name of its own, and nothing that
// speaks of more than one school.
const provesOneSchool = (text: string): boolean => {
  const comparableText = comparableSchoolTextOf(text);
  if (SCHOOL_LIST_SIGN.test(comparableText) || GROUP_PREFIX.test(comparableText)) return false;
  const words = wordsOfSchoolText(text).filter((word) => word !== "");
  if (words.some((word) => WORDS_AGAINST_ONE_SCHOOL.has(word))) return false;
  if (isStateOrPrivateWithoutNumber(words)) return false;
  return words.some(isSchoolKindWord) && namesSchoolByNumberOrName(words);
};

// True when the text of the answer's one_school line for the whole post proves one school.
const namesOneSchool = (answer: unknown): boolean =>
  provesOneSchool(firstPostWideTextOf(answer, ONE_SCHOOL_LINE_KIND) ?? "");

// The school a one_school line gives, behind its third bar or else in its cabang slot, or null when
// neither text holds a kind of school.
const schoolTextOfLine = (item: unknown): string | null => {
  if (typeof item !== "string") return null;
  const parts = item.split("|");
  const kind = (parts[0] ?? "").trim().toLowerCase();
  if (kind !== ONE_SCHOOL_LINE_KIND) return null;
  const texts = [parts.slice(3).join("|"), parts[2] ?? ""].map((text) => text.trim());
  return texts.find(holdsSchoolKind) ?? null;
};

/** The school the first one_school line with a kind of school gives, or null. */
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

// The titles of the row of what every participant receives: "peserta", also behind "semua",
// "seluruh" or "setiap" and also with one word behind it, or "fasilitas" or "benefit". A best, a
// favourite or a chosen participant is a winner.
const PARTICIPANT_ROW_TITLE =
  /^(?:(?:(?:semua|seluruh|setiap) )?peserta(?: (?!(?:terbaik|favorit|terpilih)$)\S+)?|fasilitas|benefit)$/;
// The lookbehind lets a match start only where a run of marks starts, so a long run is read once.
const TITLE_END_MARKS = /(?<![^\p{L}\p{N}])[^\p{L}\p{N}]+$/u;

const isParticipantRowTitle = (title: string): boolean => {
  const bareTitle = tidyText(title).replace(TITLE_END_MARKS, "");
  return PARTICIPANT_ROW_TITLE.test(bareTitle);
};

/** True for a prize row that names a reward and is not the row of what every participant gets. */
export const isPrizeForWinners = (title: string, reward: string): boolean =>
  reward !== "" && !isParticipantRowTitle(title);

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
