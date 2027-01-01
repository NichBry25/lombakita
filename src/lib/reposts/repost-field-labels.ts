// The names the repost form prints on its fields. A refusal names a field with the same words, so a
// staff member never reads a code name. Client-safe.
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_FIELD_WORDS } from "@/lib/language/words/competition-field-words";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";

export const REPOST_FIELD_LABELS = COMPETITION_FIELD_WORDS.id.repost;

/** The names of the fields of one cabang of a repost, which calls the city of a cabang Tempat. */
export const repostCabangFieldLabelsIn = (language: AppLanguage) => ({
  ...wordsIn(COMPETITION_FIELD_WORDS, language).branch,
  locationCity: wordsIn(REPOST_FORM_WORDS, language).branches.venueLabel,
});

export const REPOST_CATEGORY_FIELD_LABELS = repostCabangFieldLabelsIn("id");

export const REPOST_FEE_WAVE_FIELD_LABELS = COMPETITION_FIELD_WORDS.id.feeWave;

export const REPOST_GROUP_LINK_FIELD_LABELS = {
  url: "Tautan grup",
  description: "Keterangan tautan grup",
} as const;

export const REPOST_PRIZE_ROW_FIELD_LABELS = {
  title: "Nama",
  description: "Hadiah",
} as const;

export const REPOST_STAGE_FIELD_LABELS = {
  title: "Nama jadwal",
  startDate: "Tanggal mulai",
  endDate: "Tanggal selesai",
} as const;

// The name a guidebook is stored under when it was given none.
export const UNNAMED_GUIDEBOOK = "Dokumen lomba";

// Stored entries also carry this name for "no name".
const OTHER_UNNAMED_GUIDEBOOK = "Buku panduan";

export const isUnnamedGuidebook = (name: string): boolean => {
  const trimmedName = name.trim();
  return ["", UNNAMED_GUIDEBOOK, OTHER_UNNAMED_GUIDEBOOK].includes(trimmedName);
};

export const REPOST_GUIDEBOOK_FIELD_LABELS = {
  name: "Nama dokumen lomba",
  url: "Tautan dokumen lomba",
  fileId: "Berkas dokumen lomba",
} as const;

/** The name of the stage that holds the event dates of the cabang. */
export const EVENT_DATES_STAGE_TITLE = "Pelaksanaan";

/**
 * The stage of a pair of event dates, or null for a pair without a first day. A stage of a single
 * day has no last day.
 */
export const eventDatesStageOf = (
  startDate: string | null,
  endDate: string | null,
): { title: string; startDate: string; endDate: string | null } | null => {
  if (!startDate) return null;
  const lastDay = !endDate || endDate === startDate ? null : endDate;
  return { title: EVENT_DATES_STAGE_TITLE, startDate, endDate: lastDay };
};

const CATEGORY_MISSING_KEY = /^categories\.(\d+)\.(\w+)$/;

const isKeyOf = <T extends object>(labels: T, key: string): key is Extract<keyof T, string> =>
  Object.hasOwn(labels, key);

/** The words staff read for one entry of a worker draft's missing fields. */
export const workerMissingFieldLabelOf = (key: string, language: AppLanguage): string => {
  const words = wordsIn(COMPETITION_FIELD_WORDS, language);
  if (isKeyOf(words.repost, key)) return words.repost[key];
  if (key === "images") return words.workerMissing.poster;
  const categoryMatch = CATEGORY_MISSING_KEY.exec(key);
  if (categoryMatch === null) return words.workerMissing.otherField;
  const [, position, field] = categoryMatch;
  if (position === undefined || field === undefined) return words.workerMissing.otherField;
  const branchNumber = Number(position) + 1;
  if (field === "registrationEndPast") {
    return words.ofBranch(branchNumber, words.workerMissing.registrationPast);
  }
  const cabangLabels = repostCabangFieldLabelsIn(language);
  if (isKeyOf(cabangLabels, field)) return words.ofBranch(branchNumber, cabangLabels[field]);
  return words.workerMissing.otherField;
};

/** The missing fields of a worker draft as one line, a label that repeats kept once. */
export const workerMissingFieldsText = (keys: readonly string[], language: AppLanguage): string => {
  const labels = keys.map((key) => workerMissingFieldLabelOf(key, language));
  return [...new Set(labels)].join(", ");
};

/** The request key of a cabang field, for example categories.2.title. */
export const categoryFieldKey = (position: number, field: string): string =>
  `categories.${position}.${field}`;

/** The request key of a fee wave field, for example categories.2.feeWaves.0.endsOn. */
export const feeWaveFieldKey = (position: number, wave: number, field: string): string =>
  `categories.${position}.feeWaves.${wave}.${field}`;

/** The request key of a prize row field, for example categories.2.prizes.0.title. */
export const prizeRowFieldKey = (position: number, row: number, field: string): string =>
  `categories.${position}.prizes.${row}.${field}`;

/** The request key of a field of one stage, for example stages.2.startDate. */
export const stageFieldKey = (position: number, field: string): string =>
  `stages.${position}.${field}`;

/** The request key of a field of one guidebook of the list, for example guidebooks.2.url. */
export const guidebookFieldKey = (position: number, field: string): string =>
  `guidebooks.${position}.${field}`;

/** The request key of a group link field, for example categories.2.groupLinks.0.url. */
export const groupLinkFieldKey = (position: number, link: number, field: string): string =>
  `categories.${position}.groupLinks.${link}.${field}`;
