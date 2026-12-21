import type { RepostCategoryValues } from "@/components/reposts/repost-form-values";
import { getCompetitionLocationLabel } from "@/lib/competitions/locations";
import { formatWib } from "@/lib/dates/date-format";
import { formatRupiah } from "@/lib/finance/payment-display";
import {
  REPOST_CATEGORY_FIELD_LABELS,
  REPOST_FIELD_LABELS,
} from "@/lib/reposts/repost-field-labels";
import type {
  ReadingCheck,
  ReadingCheckCandidate,
  ReadingCheckField,
  ReadingCheckReason,
  ReadingSource,
} from "@/server/reposts/repost-reading-checks";
import { isCalendarDate } from "@/server/reposts/repost-wib";

export const joinParts = (...parts: Array<string | null>): string =>
  parts.filter((part): part is string => Boolean(part)).join(" · ");

export const longDateOf = (date: string): string => formatWib(`${date}T00:00:00+07:00`, "longDate");

export const READING_SOURCE_LABELS: Record<ReadingSource, string> = {
  poster: "Poster",
  caption: "Keterangan",
  document: "Dokumen",
  website: "Situs",
};

export const CHECK_BADGE_LABEL = "Perlu dicek";

export const CHECK_NOTE_BY_REASON: Record<ReadingCheckReason, string> = {
  sources_differ: "Perlu dicek: sumber berbeda",
  not_stated: "Perlu dicek: tidak disebut di sumber",
  qr_only: "Perlu dicek: hanya ada kode QR",
  words_only: "Perlu dicek: hadiah hanya ditulis dengan kata",
  date_before_close: "Perlu dicek: tanggal sebelum pendaftaran ditutup",
  named_after_event: "Perlu dicek: sama dengan judul lomba",
  awarding_out_of_order: "Perlu dicek: tanggal sebelum jadwal lain",
};

export const IMAGE_CUT_OFF_LINE =
  "Gambar tampak terpotong. Periksa apakah ada bagian poster di unggahan lain.";

const QR_ONLY_LINE = "Hanya ada kode QR. Pindai kodenya lalu isi tautannya.";

export const CHECK_FIELD_LABELS: Record<ReadingCheckField, string> = {
  competition_title: REPOST_CATEGORY_FIELD_LABELS.title,
  registration_open: REPOST_FIELD_LABELS.registrationStartDate,
  registration_close: REPOST_CATEGORY_FIELD_LABELS.registrationEnd,
  submission_deadline: REPOST_CATEGORY_FIELD_LABELS.submissionDeadline,
  event_start: REPOST_FIELD_LABELS.eventStartDate,
  event_end: REPOST_FIELD_LABELS.eventEndDate,
  result_date: REPOST_FIELD_LABELS.resultAnnouncementDate,
  location: REPOST_FIELD_LABELS.location,
  fee: REPOST_CATEGORY_FIELD_LABELS.feeState,
  prize_total: REPOST_CATEGORY_FIELD_LABELS.prizeTotalAmount,
  prize_first: REPOST_CATEGORY_FIELD_LABELS.prizeFirstAmount,
  registration_link: REPOST_FIELD_LABELS.registrationUrl,
  guidebook_link: REPOST_FIELD_LABELS.guidebookUrl,
  awarding_date: REPOST_FIELD_LABELS.awardingDate,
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

const moneyValueOf = (value: string): string => {
  const match = AMOUNTS_WITH_BASIS.exec(value);
  if (match === null) return value;
  const amounts = (match[1] ?? "").split(", ").map((amount) => formatRupiah(Number(amount), "IDR"));
  return `${amounts.join(", ")}${match[2] ?? ""}`;
};

const candidateValueOf = (field: ReadingCheckField, value: string): string => {
  if (DATE_CHECK_FIELDS.includes(field)) return isCalendarDate(value) ? longDateOf(value) : value;
  if (MONEY_CHECK_FIELDS.includes(field)) return moneyValueOf(value);
  if (field === "location") return getCompetitionLocationLabel(value) || value;
  return value;
};

const candidateLineOf = (field: ReadingCheckField, candidate: ReadingCheckCandidate): string => {
  const value = candidateValueOf(field, candidate.value);
  if (candidate.source === null) return value;
  return `${READING_SOURCE_LABELS[candidate.source]}: ${value}`;
};

const dateBeforeCloseLineOf = (check: ReadingCheck): string => {
  const [candidate] = check.candidates;
  if (candidate === undefined) return CHECK_NOTE_BY_REASON.date_before_close;
  const read = `Terbaca ${longDateOf(candidate.value)}, sebelum pendaftaran ditutup`;
  if (check.suggestion === null) return `${read}.`;
  return `${read}. Mungkin maksudnya ${longDateOf(check.suggestion)}.`;
};

const awardingOutOfOrderLineOf = (check: ReadingCheck): string => {
  const [candidate] = check.candidates;
  if (candidate === undefined) return CHECK_NOTE_BY_REASON.awarding_out_of_order;
  const read = `Terbaca ${longDateOf(candidate.value)}`;
  return `${read}, sebelum pengumuman hasil, acara selesai, acara mulai atau pendaftaran ditutup.`;
};

const checkLinesOf = (check: ReadingCheck): string[] => {
  if (check.reason === "qr_only") return [QR_ONLY_LINE];
  if (check.reason === "date_before_close") return [dateBeforeCloseLineOf(check)];
  if (check.reason === "awarding_out_of_order") return [awardingOutOfOrderLineOf(check)];
  if (check.reason === "sources_differ" || check.reason === "words_only") {
    return check.candidates.map((candidate) => candidateLineOf(check.field, candidate));
  }
  return [CHECK_NOTE_BY_REASON[check.reason]];
};

export type CheckRow = { key: string; label: string; lines: string[] };

export const checkRowsOf = (checks: ReadingCheck[]): CheckRow[] =>
  checks.map((check) => ({
    key: `${check.field}:${check.cabangIndex ?? "all"}`,
    label: joinParts(CHECK_FIELD_LABELS[check.field], check.cabangLabel),
    lines: checkLinesOf(check),
  }));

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
): RepostCheckNotes => {
  const notes: RepostCheckNotes = { lomba: {}, cabang: {} };
  for (const check of checks) {
    const note = CHECK_NOTE_BY_REASON[check.reason];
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
