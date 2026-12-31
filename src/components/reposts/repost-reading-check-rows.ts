import { CHECK_BADGE_LABEL } from "@/components/institution/dokumen-lomba-texts";
import type { RepostCategoryValues } from "@/components/reposts/repost-form-values";
import { getCompetitionLocationLabel } from "@/lib/competitions/locations";
import { formatWib } from "@/lib/dates/date-format";
import { formatRupiah } from "@/lib/finance/payment-display";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { AI_FILL_WORDS, type FeeBasisSuffix } from "@/lib/language/words/ai-fill-words";
import { COMPETITION_FIELD_WORDS } from "@/lib/language/words/competition-field-words";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";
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
    stage: wordsIn(REPOST_FORM_WORDS, language).stages.heading,
  };
};

const DATE_CHECK_FIELDS: readonly ReadingCheckField[] = [
  "registration_open",
  "registration_close",
  "submission_deadline",
  "event_start",
  "event_end",
  "result_date",
  "stage",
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

/** The labels of checkRowsOf with the two event days named as a cabang of a repost names them. */
export const repostCheckFieldLabelsOf = (
  language: AppLanguage,
): Record<ReadingCheckField, string> => {
  const { branch } = wordsIn(COMPETITION_FIELD_WORDS, language);
  return {
    ...checkFieldLabelsOf(language),
    event_start: branch.eventStartDate,
    event_end: branch.eventEndDate,
  };
};

export const checkRowsOf = (
  checks: ReadingCheck[],
  language: AppLanguage,
  fieldLabels: Record<ReadingCheckField, string> = checkFieldLabelsOf(language),
): CheckRow[] =>
  checks.map((check) => {
    const target = `${check.field}:${check.cabangIndex ?? "all"}`;
    const { stageName } = check;
    // A stage name can carry two checks, which differ in their values.
    const values = check.candidates.map((candidate) => candidate.value);
    return {
      key: stageName === undefined ? target : `${target}:${stageName}:${values.join(",")}`,
      label: joinParts(fieldLabels[check.field], check.cabangLabel, stageName ?? null),
      lines: checkLinesOf(check, language),
    };
  });

export type RepostCabangNoteField =
  | "title"
  | "registrationStartDate"
  | "registrationEnd"
  | "submissionDeadline"
  | "eventStartDate"
  | "eventEndDate"
  | "resultAnnouncementDate"
  | "location"
  | "registrationUrl"
  | "fee"
  | "prizes";

// The notes under the empty fields of the repost form, keyed by the key of the cabang card they
// belong to.
export type RepostCheckNotes = Record<string, Partial<Record<RepostCabangNoteField, string>>>;

export const EMPTY_CHECK_NOTES: RepostCheckNotes = {};

const CABANG_NOTE_FIELD_OF_CHECK: Partial<Record<ReadingCheckField, RepostCabangNoteField>> = {
  competition_title: "title",
  registration_open: "registrationStartDate",
  registration_close: "registrationEnd",
  submission_deadline: "submissionDeadline",
  event_start: "eventStartDate",
  event_end: "eventEndDate",
  result_date: "resultAnnouncementDate",
  location: "location",
  registration_link: "registrationUrl",
  fee: "fee",
  prize_total: "prizes",
  prize_first: "prizes",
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
 * The notes a reading's checks leave under the form's fields, on the cabang cards the reading is
 * being used for. None when usedCategories is undefined. Of two checks under one field the later
 * one stands, except that a line on sources that differ is never replaced by a qr_only line.
 */
export const checkNotesOf = (
  checks: ReadingCheck[],
  usedCategories: RepostCategoryValues[] | undefined,
  language: AppLanguage,
): RepostCheckNotes => {
  const { checkNotes } = wordsIn(AI_FILL_WORDS, language);
  const notes: RepostCheckNotes = {};
  if (usedCategories === undefined) return notes;
  for (const check of checks) {
    const field = CABANG_NOTE_FIELD_OF_CHECK[check.field];
    if (field === undefined) continue;
    for (const category of cabangOfCheck(check, usedCategories)) {
      const writtenNote = notes[category.key]?.[field];
      if (check.reason === "qr_only" && writtenNote === checkNotes.sources_differ) continue;
      notes[category.key] = { ...notes[category.key], [field]: checkNotes[check.reason] };
    }
  }
  return notes;
};
