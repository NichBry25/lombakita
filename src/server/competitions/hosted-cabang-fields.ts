import { validateCompetitionTimeline } from "@/lib/competitions/competition-timeline";
import { hasImplausibleTypedYear } from "@/lib/competitions/plausible-year";
import { wordsIn } from "@/lib/language/words";
import { PUBLISH_LOCK_WORDS } from "@/lib/language/words/publish-lock-words";
import type { BranchRefusalReason } from "@/lib/language/words/branch-editor-words";
import type { RepostValueReason } from "@/lib/language/words/repost-value-words";
import {
  MAX_GROUP_LINK_DESCRIPTION_LENGTH,
  MAX_GROUP_LINKS_PER_CABANG,
  type GroupLink,
} from "@/lib/competitions/group-links";
import { MAX_COMPETITION_TOPICS } from "@/lib/competitions/topics";
import {
  categoryFieldKey,
  feeWaveFieldKey,
  groupLinkFieldKey,
  REPOST_CATEGORY_FIELD_LABELS,
  REPOST_GROUP_LINK_FIELD_LABELS,
} from "@/lib/reposts/repost-field-labels";
import { MAX_REPOST_CATEGORIES } from "@/lib/reposts/repost-limits";
import {
  BOTH_MODE_MIN_SIZE,
  CompetitionError,
  TEAM_MODE_MIN_SIZE,
  validatePublishChecklist,
  type PublishValidationCandidate,
  type PublishValidationFailure,
  type PublishValidationResult,
} from "@/server/competitions/competition-core";
import { isPhysicalLocation } from "@/server/competitions/edit-classification";
import {
  isBody,
  readDateAndTime,
  readLink,
  readText,
  readWholeNumber,
  type Body,
  type DateAndTime,
  type FieldRef,
} from "@/server/reposts/repost-body-readers";
import {
  closeInstantOf,
  readCategory,
  type RepostCategoryInput,
} from "@/server/reposts/repost-category-fields";
import { RepostError } from "@/server/reposts/repost-error";
import { hasLineBreakOrControlCharacter } from "@/server/reposts/repost-link-key";

export type HostedCategoryInput = RepostCategoryInput & {
  id: string | null;
  minimumParticipantEntries: number | null;
  resultAnnouncement: DateAndTime | null;
};

// Null when the request leaves the key out: the save then keeps the links the cabang has.
export type HostedCabangRequest = HostedCategoryInput & { groupLinks: GroupLink[] | null };

export const CATEGORY_NOT_FOUND_MESSAGE = "Cabang tidak ditemukan di lomba ini.";

export const CATEGORY_OWNED_FIELD_MESSAGE =
  "Pengaturan ini diatur per cabang. Ubah lewat bagian Cabang lomba.";

const MAX_MINIMUM_PARTICIPANT_ENTRIES = 2_147_483_647;

const invalidHostedValue = (
  field: string,
  message: string,
  reason?: BranchRefusalReason | RepostValueReason,
): CompetitionError =>
  new CompetitionError("competition_invalid_value", 400, message, { fields: [field], ...reason });

const asCompetitionError = (error: unknown): unknown => {
  if (!(error instanceof RepostError) || error.code !== "repost_invalid_value") return error;
  return new CompetitionError("competition_invalid_value", 400, error.message, {
    fields: error.details?.fields,
    reason: error.details?.reason,
    limit: error.details?.limit,
  });
};

const readCategoryId = (source: Body, index: number): string | null => {
  const raw = source.id;
  if (raw === undefined || raw === null) return null;
  if (typeof raw === "string" && raw !== "") return raw;
  throw invalidHostedValue(categoryFieldKey(index, "id"), CATEGORY_NOT_FOUND_MESSAGE);
};

const assertPaidWaves = (category: RepostCategoryInput, index: number): void => {
  const lastIndex = category.feeWaves.length - 1;

  const freeWave = category.feeWaves.findIndex((wave) => wave.amount === 0);
  if (freeWave !== -1) {
    throw invalidHostedValue(
      feeWaveFieldKey(index, freeWave, "amount"),
      "Harga setiap gelombang harus lebih dari Rp0.",
      { reason: "free_wave_price" },
    );
  }

  const lastWave = category.feeWaves[lastIndex];
  if (lastWave !== undefined && lastWave.endsOn !== null) {
    throw invalidHostedValue(
      feeWaveFieldKey(index, lastIndex, "endsOn"),
      "Gelombang terakhir tidak boleh punya tanggal akhir. Harga terakhir berlaku sampai pendaftaran cabang ditutup.",
    );
  }

  const closeDate = category.registrationEnd?.date ?? null;
  if (closeDate === null) return;
  const lateWave = category.feeWaves.findIndex(
    (wave, position) => position < lastIndex && wave.endsOn !== null && wave.endsOn >= closeDate,
  );
  if (lateWave !== -1) {
    throw invalidHostedValue(
      feeWaveFieldKey(index, lateWave, "endsOn"),
      "Tanggal akhir gelombang harus sebelum tanggal penutupan pendaftaran cabang.",
      { reason: "wave_end_not_before_close" },
    );
  }
};

const readHostedTeamSizes = (
  category: RepostCategoryInput,
  index: number,
): Pick<RepostCategoryInput, "minTeamSize" | "maxTeamSize"> => {
  const { mode, minTeamSize, maxTeamSize } = category;
  if (mode === "team" && minTeamSize !== null && minTeamSize < TEAM_MODE_MIN_SIZE) {
    throw invalidHostedValue(
      categoryFieldKey(index, "minTeamSize"),
      `team mode requires minTeamSize >= ${TEAM_MODE_MIN_SIZE}`,
      { reason: "team_size_below_minimum", limit: TEAM_MODE_MIN_SIZE },
    );
  }
  if (mode === "both" && minTeamSize !== null) {
    return { minTeamSize: BOTH_MODE_MIN_SIZE, maxTeamSize };
  }
  return { minTeamSize, maxTeamSize };
};

// The URL parser also reads https:x, https:/x and https: followed by backslashes as https
// addresses, which the scheme check of the group link table refuses.
const HTTP_OR_HTTPS_PREFIX = /^https?:\/\//i;

// Direction marks can make an address or a description show other text than it holds.
const DIRECTION_MARK = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/;

const readGroupLink = (raw: unknown, index: number, linkIndex: number): GroupLink => {
  const urlKey = groupLinkFieldKey(index, linkIndex, "url");
  const descriptionKey = groupLinkFieldKey(index, linkIndex, "description");
  if (!isBody(raw)) throw invalidHostedValue(urlKey, "Tautan grup tidak valid.");

  const url = readLink(raw, "url", { key: urlKey, label: REPOST_GROUP_LINK_FIELD_LABELS.url });
  if (url === null) {
    throw invalidHostedValue(urlKey, "Isi alamat tautan grup.", { reason: "group_link_missing" });
  }
  if (!HTTP_OR_HTTPS_PREFIX.test(url)) {
    throw invalidHostedValue(urlKey, "Tautan grup harus diawali http:// atau https://.", {
      reason: "not_a_web_link",
    });
  }
  if (DIRECTION_MARK.test(url)) {
    throw invalidHostedValue(
      urlKey,
      "Tautan grup memuat karakter tersembunyi. Ketik ulang tautannya.",
      { reason: "group_link_hidden_characters" },
    );
  }

  const description = readText(
    raw,
    "description",
    { key: descriptionKey, label: REPOST_GROUP_LINK_FIELD_LABELS.description },
    MAX_GROUP_LINK_DESCRIPTION_LENGTH,
  );
  if (description !== null && hasLineBreakOrControlCharacter(description)) {
    throw invalidHostedValue(descriptionKey, "Keterangan tautan grup harus satu baris.", {
      reason: "group_link_note_not_one_line",
    });
  }
  if (description !== null && DIRECTION_MARK.test(description)) {
    throw invalidHostedValue(
      descriptionKey,
      "Keterangan tautan grup memuat karakter tersembunyi. Ketik ulang keterangannya.",
      { reason: "group_link_note_hidden_characters" },
    );
  }
  return { url, description };
};

const readGroupLinks = (source: Body, index: number): GroupLink[] | null => {
  const raw = source.groupLinks;
  if (raw === undefined) return null;

  const listKey = categoryFieldKey(index, "groupLinks");
  if (!Array.isArray(raw)) throw invalidHostedValue(listKey, "Tautan grup harus berupa daftar.");
  if (raw.length > MAX_GROUP_LINKS_PER_CABANG) {
    throw invalidHostedValue(
      listKey,
      `Maksimal ${MAX_GROUP_LINKS_PER_CABANG} tautan grup per cabang.`,
      { reason: "too_many_group_links", limit: MAX_GROUP_LINKS_PER_CABANG },
    );
  }

  const links = raw.map((item, linkIndex) => readGroupLink(item, index, linkIndex));
  const repeatedAt = links.findIndex(
    (link, linkIndex) => links.findIndex((other) => other.url === link.url) < linkIndex,
  );
  if (repeatedAt !== -1) {
    throw invalidHostedValue(
      groupLinkFieldKey(index, repeatedAt, "url"),
      "Tautan grup ini sudah ada di cabang ini.",
      { reason: "group_link_repeated" },
    );
  }
  return links;
};

// A date as it can be typed, with a year of any number of digits.
const TYPED_DATE_SHAPE = /^\d+-\d{2}-\d{2}$/;

type SentDate = { key: string; sent: unknown; storedDate: string | null };

const sentDateOf = (value: unknown): unknown => (isBody(value) ? value.date : null);

const sentDatesOf = (
  source: Body,
  index: number,
  stored: HostedCategoryInput | undefined,
): SentDate[] => {
  const cabangDates = (
    ["registrationEnd", "submissionDeadline", "resultAnnouncement"] as const
  ).map((field) => ({
    key: categoryFieldKey(index, field),
    sent: sentDateOf(source[field]),
    storedDate: stored?.[field]?.date ?? null,
  }));
  const feeWaves: unknown[] = Array.isArray(source.feeWaves) ? source.feeWaves : [];
  const waveEndDates = feeWaves.map((wave, position) => ({
    key: feeWaveFieldKey(index, position, "endsOn"),
    sent: isBody(wave) ? wave.endsOn : null,
    storedDate: stored?.feeWaves[position]?.endsOn ?? null,
  }));
  return [...cabangDates, ...waveEndDates];
};

const hasRefusedYear = ({ sent, storedDate }: SentDate): boolean => {
  if (typeof sent !== "string") return false;
  const date = sent.trim();
  if (date === storedDate) return false;
  return TYPED_DATE_SHAPE.test(date) && hasImplausibleTypedYear(date);
};

// Reads the dates as they were sent, so a year of five digits is answered for its year and not for
// its length. A date the published cabang already stores stays, so it blocks no other change.
const assertPlausibleSentYears = (
  raw: unknown,
  index: number,
  publishedCabang: readonly HostedCategoryInput[],
): void => {
  if (!isBody(raw)) return;
  const stored = publishedCabang.find((cabang) => cabang.id === raw.id);
  const refused = sentDatesOf(raw, index, stored).find(hasRefusedYear);
  if (refused === undefined) return;
  const sentence = wordsIn(PUBLISH_LOCK_WORDS, "id").timeline.implausibleYear;
  throw invalidHostedValue(refused.key, sentence, { reason: "implausible_year" });
};

const readHostedCategory = (
  raw: unknown,
  index: number,
  publishedCabang: readonly HostedCategoryInput[],
): HostedCabangRequest => {
  assertPlausibleSentYears(raw, index, publishedCabang);
  const shared = readCategory(raw, index);
  const source = raw as Body;
  const id = readCategoryId(source, index);

  if (shared.feeState === "not_stated") {
    throw invalidHostedValue(
      categoryFieldKey(index, "feeState"),
      "Cabang berbayar harus menyebut harganya. Pilih Gratis atau isi gelombang biaya.",
    );
  }
  if (shared.feeState === "stated") assertPaidWaves(shared, index);

  const minimumRef: FieldRef = {
    key: categoryFieldKey(index, "minimumParticipantEntries"),
    label: REPOST_CATEGORY_FIELD_LABELS.minimumParticipantEntries,
  };
  const resultRef: FieldRef = {
    key: categoryFieldKey(index, "resultAnnouncement"),
    label: REPOST_CATEGORY_FIELD_LABELS.resultAnnouncement,
  };

  return {
    ...shared,
    ...readHostedTeamSizes(shared, index),
    id,
    feeBasis: null,
    prizeTotalAmount: null,
    prizeFirstAmount: null,
    minimumParticipantEntries: readWholeNumber(
      source,
      "minimumParticipantEntries",
      minimumRef,
      MAX_MINIMUM_PARTICIPANT_ENTRIES,
    ),
    groupLinks: readGroupLinks(source, index),
    resultAnnouncement: readDateAndTime(source, "resultAnnouncement", resultRef),
  };
};

/**
 * The cabang list of a request, each one checked against itself. Whether it is complete is a later
 * question. A published competition passes its stored cabang, whose dates keep their years.
 */
export const readHostedCategories = (
  raw: unknown,
  publishedCabang: readonly HostedCategoryInput[] = [],
): HostedCabangRequest[] => {
  if (!Array.isArray(raw)) {
    throw invalidHostedValue("categories", "Cabang lomba harus berupa daftar.");
  }
  if (raw.length > MAX_REPOST_CATEGORIES) {
    throw invalidHostedValue("categories", `Maksimal ${MAX_REPOST_CATEGORIES} cabang lomba.`, {
      reason: "too_many_branches",
      limit: MAX_REPOST_CATEGORIES,
    });
  }
  if (raw.length === 0) {
    throw invalidHostedValue("categories", "Lomba harus punya minimal satu cabang.", {
      reason: "branches_missing",
    });
  }
  try {
    return raw.map((item, index) => readHostedCategory(item, index, publishedCabang));
  } catch (error) {
    throw asCompetitionError(error);
  }
};

const missingFailure = (field: string): PublishValidationFailure => ({
  field,
  code: "missing",
  message: `${field} is required to publish`,
});

const missingKeysOfCategory = (category: HostedCategoryInput): string[] => {
  const keys: string[] = [];
  if (category.title.trim() === "") keys.push("title");
  if (category.registrationEnd === null) keys.push("registrationEnd");
  if (category.submissionDeadline === null) keys.push("submissionDeadline");
  if (category.audience.length === 0) keys.push("audience");
  if (category.mode === null) keys.push("mode");
  if (category.mode === "team" && category.minTeamSize === null) keys.push("minTeamSize");
  if (category.mode === "team" && category.maxTeamSize === null) keys.push("maxTeamSize");
  if (category.mode === "both" && category.maxTeamSize === null) keys.push("maxTeamSize");
  if (category.feeState === null) keys.push("feeState");
  if (category.feeState === "stated" && category.feeWaves.length === 0) keys.push("feeWaves");
  if (category.topics.length < 1 || category.topics.length > MAX_COMPETITION_TOPICS) {
    keys.push("topics");
  }
  if (category.resultAnnouncement === null) keys.push("resultAnnouncement");
  return keys;
};

/** What a cabang list still lacks before it can publish, as failures keyed by request field. */
export const findMissingHostedCabangFields = (
  categories: readonly HostedCategoryInput[],
): PublishValidationFailure[] => {
  if (categories.length === 0) {
    return [
      {
        field: "categories",
        code: "missing",
        message: "at least one category is required to publish",
      },
    ];
  }
  if (categories.length > MAX_REPOST_CATEGORIES) {
    return [
      {
        field: "categories",
        code: "missing",
        message: `at most ${MAX_REPOST_CATEGORIES} categories are allowed`,
      },
    ];
  }
  return categories.flatMap((category, index) =>
    missingKeysOfCategory(category).map((key) => missingFailure(categoryFieldKey(index, key))),
  );
};

export const SUBMISSION_DEADLINE_OUTSIDE_EVENT_MESSAGE =
  "Batas pengumpulan karya harus setelah lomba dimulai dan paling lambat saat lomba berakhir.";

const CABANG_KEY_OF_TIMELINE_FIELD: Record<string, string> = {
  registrationEndAt: "registrationEnd",
  resultAnnouncementAt: "resultAnnouncement",
};

const instantOrNull = (value: DateAndTime | null): Date | null =>
  value === null ? null : closeInstantOf(value);

type HostedEventDates = Pick<
  PublishValidationCandidate,
  "registrationStartAt" | "eventStartAt" | "eventEndAt"
>;

const timelineFailuresOfCategory = (
  candidate: HostedEventDates,
  category: HostedCategoryInput,
  index: number,
): PublishValidationFailure[] =>
  validateCompetitionTimeline(
    {
      registrationStartAt: candidate.registrationStartAt,
      registrationEndAt: instantOrNull(category.registrationEnd),
      eventStartAt: candidate.eventStartAt,
      eventEndAt: candidate.eventEndAt,
      resultAnnouncementAt: instantOrNull(category.resultAnnouncement),
    },
    "id",
  ).map((error) => ({
    field: categoryFieldKey(index, CABANG_KEY_OF_TIMELINE_FIELD[error.field] ?? error.field),
    code: "out_of_order" as const,
    message: error.message,
  }));

const closeFailuresOfCategory = (
  category: HostedCategoryInput,
  index: number,
  now: Date,
): PublishValidationFailure[] => {
  const close = instantOrNull(category.registrationEnd);
  if (close === null || close.getTime() > now.getTime()) return [];
  return [
    {
      field: categoryFieldKey(index, "registrationEnd"),
      code: "not_in_future",
      message: "registrationEndAt must be in the future at publish time",
    },
  ];
};

const submissionWindowFailuresOfCategory = (
  candidate: HostedEventDates,
  category: HostedCategoryInput,
  index: number,
): PublishValidationFailure[] => {
  const deadline = instantOrNull(category.submissionDeadline);
  if (deadline === null) return [];
  const { eventStartAt, eventEndAt } = candidate;
  const atOrBeforeStart = eventStartAt !== null && deadline.getTime() <= eventStartAt.getTime();
  const afterEnd = eventEndAt !== null && deadline.getTime() > eventEndAt.getTime();
  if (!atOrBeforeStart && !afterEnd) return [];
  return [
    {
      field: categoryFieldKey(index, "submissionDeadline"),
      code: "out_of_order",
      message: SUBMISSION_DEADLINE_OUTSIDE_EVENT_MESSAGE,
    },
  ];
};

export const HOSTED_CITY_MISSING_MESSAGE = "Isi kota lokasi lomba.";

const findMissingHostedCity = (
  candidate: PublishValidationCandidate,
): PublishValidationFailure[] => {
  if (!isPhysicalLocation(candidate.location) || candidate.locationCity !== null) return [];
  return [{ field: "locationCity", code: "missing", message: HOSTED_CITY_MISSING_MESSAGE }];
};

/**
 * The publish checklist of a hosted competition: the competition's own fields and dates, then the
 * fields each cabang lacks, then each cabang's dates against the competition's. Every failure is
 * listed, none short-circuits.
 */
export const validateHostedPublishChecklist = (
  candidate: PublishValidationCandidate,
  categories: readonly HostedCategoryInput[],
  now: Date,
): PublishValidationResult => {
  const failures: PublishValidationFailure[] = [
    ...validatePublishChecklist(candidate).failures,
    ...findMissingHostedCity(candidate),
    ...findMissingHostedCabangFields(categories),
  ];
  categories.forEach((category, index) => {
    failures.push(
      ...timelineFailuresOfCategory(candidate, category, index),
      ...closeFailuresOfCategory(category, index, now),
      ...submissionWindowFailuresOfCategory(candidate, category, index),
    );
  });
  return { passed: failures.length === 0, failures };
};

/**
 * Each cabang's close, result date and submission deadline against the competition's registration
 * start and event dates, judged as the publish checklist judges them, cabang by cabang.
 */
export const findHostedCabangDateFailures = (
  dates: HostedEventDates,
  categories: readonly HostedCategoryInput[],
): PublishValidationFailure[] =>
  categories.flatMap((category, index) => [
    ...timelineFailuresOfCategory(dates, category, index),
    ...submissionWindowFailuresOfCategory(dates, category, index),
  ]);

/** The latest result announcement instant of the list, or null when no cabang sets one. */
export const latestHostedResultAnnouncement = (
  categories: readonly HostedCategoryInput[],
): Date | null => {
  let latest: Date | null = null;
  for (const category of categories) {
    if (category.resultAnnouncement === null) continue;
    const instant = closeInstantOf(category.resultAnnouncement);
    if (latest === null || instant.getTime() > latest.getTime()) latest = instant;
  }
  return latest;
};
