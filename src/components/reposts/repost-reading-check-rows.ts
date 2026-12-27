import { CHECK_BADGE_LABEL } from "@/components/institution/dokumen-lomba-texts";
import type { RepostCategoryValues } from "@/components/reposts/repost-form-values";
import { getCompetitionLocationLabel } from "@/lib/competitions/locations";
import { formatWib } from "@/lib/dates/date-format";
import { formatRupiah } from "@/lib/finance/payment-display";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { AI_FILL_WORDS, type FeeBasisSuffix } from "@/lib/language/words/ai-fill-words";
import { COMPETITION_FIELD_WORDS } from "@/lib/language/words/competition-field-words";
import type {
  ReadingCheck,
  ReadingCheckCandidate,
  ReadingCheckField,
} from "@/server/reposts/repost-reading-checks";
import { isCalendarDate } from "@/server/reposts/repost-wib";

export const joinParts = (...parts: Array<string | null>): string =>
  parts.filter((part): part is string => Boolean(part)).join(" · ");

export const longDateOf = (date: string, language: AppLanguage): string =>
  formatWib(`${date}T00:00:00+07:00`, "longDate", language);

export { CHECK_BADGE_LABEL };

const checkFieldLabelsOf = (language: AppLanguage): Record<ReadingCheckField, string> => {
  const { repost, branch } = wordsIn(COMPETITION_FIELD_WORDS, language);
  return {
    competition_title: branch.title,
    registration_open: repost.registrationStartDate,
    registration_close: branch.registrationEnd,
    submission_deadline: branch.submissionDeadline,
    event_start: repost.eventStartDate,
    event_end: repost.eventEndDate,
    result_date: repost.resultAnnouncementDate,
    location: repost.location,
    fee: branch.feeState,
    prize_total: branch.prizeTotalAmount,
    prize_first: branch.prizeFirstAmount,
    registration_link: repost.registrationUrl,
    guidebook_link: repost.guidebookUrl,
    awarding_date: repost.awardingDate,
  };
};

const DATE_CHECK_FIELDS: readonly ReadingCheckField[] = [
  "registration_open",
  "registration_close",
  "submission_deadline",
  "event_start",
  "event_end",
  "result_date",
];
const MONEY_CHECK_FIELDS: readonly ReadingCheckField[] = ["fee", "prize_total", "prize_first"];
const AMOUNTS_WITH_BASIS = /^(\d+(?:, \d+)*)( per orang| per tim)?$/;

const moneyValueOf = (value: string, language: AppLanguage): string => {
  const match = AMOUNTS_WITH_BASIS.exec(value);
  if (match === null) return value;
  const amounts = (match[1] ?? "")
    .split(", ")
    .map((amount) => formatRupiah(Number(amount), "IDR", language));
  const basis = match[2] as FeeBasisSuffix | undefined;
  const { feeBasisSuffixes } = wordsIn(AI_FILL_WORDS, language);
  const shownBasis = basis === undefined ? "" : feeBasisSuffixes[basis];
  return `${amounts.join(", ")}${shownBasis}`;
};

const candidateValueOf = (
  field: ReadingCheckField,
  value: string,
  language: AppLanguage,
): string => {
  if (DATE_CHECK_FIELDS.includes(field)) {
    return isCalendarDate(value) ? longDateOf(value, language) : value;
  }
  if (MONEY_CHECK_FIELDS.includes(field)) return moneyValueOf(value, language);
  if (field === "location") return getCompetitionLocationLabel(value, language) || value;
  return value;
};

const candidateLineOf = (
  field: ReadingCheckField,
  candidate: ReadingCheckCandidate,
  language: AppLanguage,
): string => {
  const value = candidateValueOf(field, candidate.value, language);
  if (candidate.source === null) return value;
  return `${wordsIn(AI_FILL_WORDS, language).sources[candidate.source]}: ${value}`;
};

const dateBeforeCloseLineOf = (check: ReadingCheck, language: AppLanguage): string => {
  const words = wordsIn(AI_FILL_WORDS, language);
  const [candidate] = check.candidates;
  if (candidate === undefined) return words.checkNotes.date_before_close;
  const read = words.dateBeforeClose(longDateOf(candidate.value, language));
  if (check.suggestion === null) return `${read}.`;
  return `${read}. ${words.suggestedDate(longDateOf(check.suggestion, language))}`;
};

const awardingOutOfOrderLineOf = (check: ReadingCheck, language: AppLanguage): string => {
  const words = wordsIn(AI_FILL_WORDS, language);
  const [candidate] = check.candidates;
  if (candidate === undefined) return words.checkNotes.awarding_out_of_order;
  return words.awardingOutOfOrder(longDateOf(candidate.value, language));
};

const checkLinesOf = (check: ReadingCheck, language: AppLanguage): string[] => {
  const words = wordsIn(AI_FILL_WORDS, language);
  if (check.reason === "qr_only") return [words.qrOnly];
  if (check.reason === "date_before_close") return [dateBeforeCloseLineOf(check, language)];
  if (check.reason === "awarding_out_of_order") return [awardingOutOfOrderLineOf(check, language)];
  if (check.reason === "sources_differ" || check.reason === "words_only") {
    return check.candidates.map((candidate) => candidateLineOf(check.field, candidate, language));
  }
  return [words.checkNotes[check.reason]];
};

export type CheckRow = { key: string; label: string; lines: string[] };

export const checkRowsOf = (checks: ReadingCheck[], language: AppLanguage): CheckRow[] => {
  const fieldLabels = checkFieldLabelsOf(language);
  return checks.map((check) => ({
    key: `${check.field}:${check.cabangIndex ?? "all"}`,
    label: joinParts(fieldLabels[check.field], check.cabangLabel),
    lines: checkLinesOf(check, language),
  }));
};

export type RepostLombaNoteField =
  | "registrationStartDate"
  | "eventStartDate"
  | "eventEndDate"
  | "resultAnnouncementDate"
  | "awardingDate"
  | "location"
  | "registrationUrl"
  | "guidebookUrl";

export type RepostCabangNoteField =
  | "title"
  | "registrationEnd"
  | "submissionDeadline"
  | "fee"
  | "prizeTotalAmount"
  | "prizeFirstAmount";

// The notes under the empty fields of the repost form, the cabang ones keyed by the key of the
// cabang card they belong to.
export type RepostCheckNotes = {
  lomba: Partial<Record<RepostLombaNoteField, string>>;
  cabang: Record<string, Partial<Record<RepostCabangNoteField, string>>>;
};

export const EMPTY_CHECK_NOTES: RepostCheckNotes = { lomba: {}, cabang: {} };

const LOMBA_NOTE_FIELD_OF_CHECK: Partial<Record<ReadingCheckField, RepostLombaNoteField>> = {
  registration_open: "registrationStartDate",
  event_start: "eventStartDate",
  event_end: "eventEndDate",
  result_date: "resultAnnouncementDate",
  awarding_date: "awardingDate",
  location: "location",
  registration_link: "registrationUrl",
  guidebook_link: "guidebookUrl",
};

const CABANG_NOTE_FIELD_OF_CHECK: Partial<Record<ReadingCheckField, RepostCabangNoteField>> = {
  competition_title: "title",
  registration_close: "registrationEnd",
  submission_deadline: "submissionDeadline",
  fee: "fee",
  prize_total: "prizeTotalAmount",
  prize_first: "prizeFirstAmount",
};

const cabangOfCheck = (
  check: ReadingCheck,
  usedCategories: RepostCategoryValues[],
): RepostCategoryValues[] => {
  if (check.cabangIndex === null) return usedCategories;
  const category = usedCategories[check.cabangIndex];
  return category === undefined ? [] : [category];
};

/**
 * The notes a reading's checks leave under the form's fields. A cabang field is noted only on the
 * cabang cards the reading is being used for, and not at all when usedCategories is undefined.
 */
export const checkNotesOf = (
  checks: ReadingCheck[],
  usedCategories: RepostCategoryValues[] | undefined,
  language: AppLanguage,
): RepostCheckNotes => {
  const { checkNotes } = wordsIn(AI_FILL_WORDS, language);
  const notes: RepostCheckNotes = { lomba: {}, cabang: {} };
  for (const check of checks) {
    const note = checkNotes[check.reason];
    const lombaField = LOMBA_NOTE_FIELD_OF_CHECK[check.field];
    if (lombaField !== undefined) {
      notes.lomba[lombaField] = note;
      continue;
    }
    const cabangField = CABANG_NOTE_FIELD_OF_CHECK[check.field];
    if (cabangField === undefined || usedCategories === undefined) continue;
    for (const category of cabangOfCheck(check, usedCategories)) {
      notes.cabang[category.key] = { ...notes.cabang[category.key], [cabangField]: note };
    }
  }
  return notes;
};
