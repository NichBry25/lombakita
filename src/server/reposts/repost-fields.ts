import { toDialDigits } from "@/lib/competitions/organizer-contact";
import {
  validateCompetitionTimeline,
  type CompetitionTimelineField,
} from "@/lib/competitions/competition-timeline";
import { COMPETITION_LOCATION_VALUES } from "@/lib/competitions/locations";
import { REPOST_FIELD_LABELS } from "@/lib/reposts/repost-field-labels";
import { MAX_REPOST_CONTACTS, MAX_REPOST_DESCRIPTION_LENGTH } from "@/lib/reposts/repost-limits";
import { competitions, repostSourcePlatformEnum } from "@/server/db/schema";
import {
  isBody,
  readChoice,
  readDate,
  readLink,
  readText,
  type Body,
  type FieldRef,
} from "@/server/reposts/repost-body-readers";
import {
  cabangDateColumns,
  findMissingCategoryFields,
  readCategories,
  type RepostCabangInput,
} from "@/server/reposts/repost-category-fields";
import { invalidRepostValue } from "@/server/reposts/repost-error";
import { repostLinkKey } from "@/server/reposts/repost-link-key";
import { END_OF_DAY_WIB, START_OF_DAY_WIB, wibInstant } from "@/server/reposts/repost-wib";

export type RepostRow = typeof competitions.$inferSelect;
export type RepostPatch = Partial<typeof competitions.$inferInsert>;

const MIN_TITLE_LENGTH = 5;
const MAX_TITLE_LENGTH = 200;
const MAX_SHORT_TEXT_LENGTH = 200;
const MAX_CONTACT_NAME_LENGTH = 100;
const MAX_CONTACT_ROLE_LENGTH = 100;

export type RepostContactInput = { name: string; phone: string | null; roleLabel: string | null };

export type RepostInput = {
  title?: string;
  organizerDisplayName?: string | null;
  organizerWebsiteUrl?: string | null;
  originalPostUrl?: string | null;
  sourcePlatform?: RepostRow["sourcePlatform"];
  sourcePlatformOther?: string | null;
  sourceAccount?: string | null;
  sourceTakenOn?: string | null;
  registrationUrl?: string | null;
  guidebookUrl?: string | null;
  registrationStartDate?: string | null;
  eventStartDate?: string | null;
  eventEndDate?: string | null;
  resultAnnouncementDate?: string | null;
  awardingDate?: string | null;
  location?: RepostRow["location"];
  locationCity?: string | null;
  description?: string;
  contacts?: RepostContactInput[];
  categories?: RepostCabangInput[];
};

type LombaField = keyof typeof REPOST_FIELD_LABELS;

const refOf = (field: LombaField): FieldRef => ({ key: field, label: REPOST_FIELD_LABELS[field] });

const readContact = (raw: unknown): RepostContactInput => {
  const ref = refOf("contacts");
  if (!isBody(raw)) throw invalidRepostValue(ref.key, "Kontak tidak valid.");
  const name = readText(raw, "name", ref, MAX_CONTACT_NAME_LENGTH);
  if (name === null) throw invalidRepostValue(ref.key, "Nama kontak wajib diisi.");
  const phoneText = readText(raw, "phone", ref, 40);
  const phone = phoneText === null ? null : toDialDigits(phoneText);
  if (phoneText !== null && phone === null) {
    throw invalidRepostValue(ref.key, "Nomor telepon kontak tidak valid.");
  }
  return { name, phone, roleLabel: readText(raw, "roleLabel", ref, MAX_CONTACT_ROLE_LENGTH) };
};

const readContacts = (body: Body): RepostContactInput[] => {
  const ref = refOf("contacts");
  const raw = body.contacts;
  if (!Array.isArray(raw)) throw invalidRepostValue(ref.key, "Kontak harus berupa daftar.");
  if (raw.length > MAX_REPOST_CONTACTS) {
    throw invalidRepostValue(ref.key, `Maksimal ${MAX_REPOST_CONTACTS} kontak.`);
  }
  return raw.map(readContact);
};

const readDescription = (body: Body): string => {
  const ref = refOf("description");
  const raw = body.description;
  if (typeof raw !== "string") throw invalidRepostValue(ref.key, `${ref.label} harus teks.`);
  if (raw.length > MAX_REPOST_DESCRIPTION_LENGTH) {
    throw invalidRepostValue(
      ref.key,
      `${ref.label} maksimal ${MAX_REPOST_DESCRIPTION_LENGTH} karakter.`,
    );
  }
  return raw;
};

const readTitle = (body: Body): string => {
  const ref = refOf("title");
  const raw = body.title;
  if (typeof raw !== "string") throw invalidRepostValue(ref.key, `${ref.label} harus teks.`);
  const trimmed = raw.trim();
  if (trimmed.length > MAX_TITLE_LENGTH) {
    throw invalidRepostValue(ref.key, `${ref.label} maksimal ${MAX_TITLE_LENGTH} karakter.`);
  }
  return trimmed;
};

type FieldReader<K extends keyof RepostInput> = (body: Body) => RepostInput[K];

// One reader per field. A key the body does not carry is left out of the input, so a save of a
// few fields never clears the others.
const FIELD_READERS: { [K in keyof RepostInput]-?: FieldReader<K> } = {
  title: readTitle,
  organizerDisplayName: (body) =>
    readText(body, "organizerDisplayName", refOf("organizerDisplayName"), MAX_SHORT_TEXT_LENGTH),
  organizerWebsiteUrl: (body) =>
    readLink(body, "organizerWebsiteUrl", refOf("organizerWebsiteUrl")),
  originalPostUrl: (body) => readLink(body, "originalPostUrl", refOf("originalPostUrl")),
  sourcePlatform: (body) =>
    readChoice(
      body,
      "sourcePlatform",
      refOf("sourcePlatform"),
      repostSourcePlatformEnum.enumValues,
    ),
  sourcePlatformOther: (body) =>
    readText(body, "sourcePlatformOther", refOf("sourcePlatformOther"), MAX_SHORT_TEXT_LENGTH),
  sourceAccount: (body) =>
    readText(body, "sourceAccount", refOf("sourceAccount"), MAX_SHORT_TEXT_LENGTH),
  sourceTakenOn: (body) => readDate(body, "sourceTakenOn", refOf("sourceTakenOn")),
  registrationUrl: (body) => readLink(body, "registrationUrl", refOf("registrationUrl")),
  guidebookUrl: (body) => readLink(body, "guidebookUrl", refOf("guidebookUrl")),
  registrationStartDate: (body) =>
    readDate(body, "registrationStartDate", refOf("registrationStartDate")),
  eventStartDate: (body) => readDate(body, "eventStartDate", refOf("eventStartDate")),
  eventEndDate: (body) => readDate(body, "eventEndDate", refOf("eventEndDate")),
  resultAnnouncementDate: (body) =>
    readDate(body, "resultAnnouncementDate", refOf("resultAnnouncementDate")),
  awardingDate: (body) => readDate(body, "awardingDate", refOf("awardingDate")),
  location: (body) => readChoice(body, "location", refOf("location"), COMPETITION_LOCATION_VALUES),
  locationCity: (body) =>
    readText(body, "locationCity", refOf("locationCity"), MAX_SHORT_TEXT_LENGTH),
  description: readDescription,
  contacts: readContacts,
  categories: (body) => readCategories(body.categories),
};

export const parseRepostInput = (value: unknown): RepostInput => {
  if (!isBody(value)) throw invalidRepostValue("body", "Isi permintaan harus berupa objek JSON.");
  const input: Record<string, unknown> = {};
  for (const field of Object.keys(FIELD_READERS) as (keyof RepostInput)[]) {
    if (field in value) input[field] = FIELD_READERS[field](value);
  }
  return input as RepostInput;
};

const has = <K extends keyof RepostInput>(input: RepostInput, key: K): boolean => key in input;

const linkColumns = (input: RepostInput): RepostPatch => {
  const patch: RepostPatch = {};
  if (has(input, "originalPostUrl")) {
    const link = input.originalPostUrl ?? null;
    patch.originalPostUrl = link;
    patch.originalPostUrlKey = link === null ? null : repostLinkKey(link);
  }
  if (has(input, "registrationUrl")) {
    const link = input.registrationUrl ?? null;
    patch.registrationUrl = link;
    patch.registrationUrlKey = link === null ? null : repostLinkKey(link);
  }
  return patch;
};

const timelineColumns = (input: RepostInput): RepostPatch => {
  const patch: RepostPatch = {};
  const instantOf = (date: string | null | undefined, time: string): Date | null =>
    date ? wibInstant(date, time) : null;
  if (has(input, "registrationStartDate")) {
    patch.registrationStartAt = instantOf(input.registrationStartDate, START_OF_DAY_WIB);
  }
  if (has(input, "eventStartDate")) {
    patch.eventStartAt = instantOf(input.eventStartDate, START_OF_DAY_WIB);
  }
  if (has(input, "eventEndDate")) {
    patch.eventEndAt = instantOf(input.eventEndDate, END_OF_DAY_WIB);
  }
  if (has(input, "resultAnnouncementDate")) {
    patch.resultAnnouncementAt = instantOf(input.resultAnnouncementDate, START_OF_DAY_WIB);
  }
  if (has(input, "awardingDate")) {
    patch.awardingAt = instantOf(input.awardingDate, START_OF_DAY_WIB);
  }
  return patch;
};

const plainColumns = (input: RepostInput): RepostPatch => {
  const patch: RepostPatch = {};
  if (has(input, "title")) patch.title = input.title;
  if (has(input, "organizerDisplayName")) patch.organizerDisplayName = input.organizerDisplayName;
  if (has(input, "organizerWebsiteUrl")) patch.organizerWebsiteUrl = input.organizerWebsiteUrl;
  if (has(input, "sourcePlatform")) patch.sourcePlatform = input.sourcePlatform;
  if (has(input, "sourcePlatformOther")) patch.sourcePlatformOther = input.sourcePlatformOther;
  if (has(input, "sourceAccount")) patch.sourceAccount = input.sourceAccount;
  if (has(input, "sourceTakenOn")) patch.sourceTakenOn = input.sourceTakenOn;
  if (has(input, "guidebookUrl")) patch.guidebookUrl = input.guidebookUrl;
  if (has(input, "location")) patch.location = input.location;
  if (has(input, "locationCity")) patch.locationCity = input.locationCity;
  if (has(input, "description")) patch.description = input.description;
  return patch;
};

// The column that checks of the table tie to a neighbour column, settled on the merged row so a
// partial save cannot leave a pair half written.
const settlePairedColumns = (merged: RepostRow): RepostPatch => {
  const settled: RepostPatch = {};
  if (merged.sourcePlatform === "other") {
    if (merged.sourcePlatformOther === null) {
      throw invalidRepostValue("sourcePlatformOther", "Isi nama platform lainnya.");
    }
  } else {
    settled.sourcePlatformOther = null;
  }
  if (merged.location === null || merged.location === "online") settled.locationCity = null;
  return settled;
};

const TIMELINE_INPUT_FIELDS: Partial<Record<CompetitionTimelineField, LombaField>> = {
  eventStartAt: "eventStartDate",
  eventEndAt: "eventEndDate",
  resultAnnouncementAt: "resultAnnouncementDate",
};

// The registration close belongs to the cabang, so it is left out of the order check here.
const assertTimelineInOrder = (merged: RepostRow): void => {
  const [error] = validateCompetitionTimeline(
    {
      registrationStartAt: merged.registrationStartAt,
      registrationEndAt: null,
      eventStartAt: merged.eventStartAt,
      eventEndAt: merged.eventEndAt,
      resultAnnouncementAt: merged.resultAnnouncementAt,
    },
    "id",
  );
  if (!error) return;
  const field = TIMELINE_INPUT_FIELDS[error.field] ?? "eventStartDate";
  throw invalidRepostValue(field, error.message);
};

// The database clears the marker on a write that gives the row its sign-up key, and the checks that
// run before the write must see the same.
const clearedMarkerOfRowSignUpKey = (current: RepostRow, direct: RepostPatch): RepostPatch => {
  if (current.registrationUrlKey !== null) return {};
  if (direct.registrationUrlKey === null || direct.registrationUrlKey === undefined) return {};
  return { cabangFieldsMovedAt: null };
};

/** The columns a save writes, with the pairs the table checks settled against the stored row. */
export const buildRepostPatch = (current: RepostRow, input: RepostInput): RepostPatch => {
  const direct: RepostPatch = {
    ...plainColumns(input),
    ...linkColumns(input),
    ...timelineColumns(input),
  };
  const merged = { ...current, ...direct } as RepostRow;
  const clearedMarker = clearedMarkerOfRowSignUpKey(current, direct);
  // While the values stand on the cabang, the dates of the row repeat the first cabang, which its
  // own check has judged.
  const valuesStandOnRow =
    current.cabangFieldsMovedAt === null || clearedMarker.cabangFieldsMovedAt === null;
  if (valuesStandOnRow) assertTimelineInOrder(merged);
  return {
    ...direct,
    ...settlePairedColumns(merged),
    ...clearedMarker,
    updatedAt: new Date(),
  };
};

/**
 * The columns of the repost row that repeat the first cabang of a save whose values stand on the
 * cabang. The row keeps no sign-up key then, so the link is held by the cabang alone.
 */
export const mirrorColumnsOfFirstCabang = (first: RepostCabangInput, now: Date): RepostPatch => ({
  cabangFieldsMovedAt: now,
  registrationUrl: first.registrationUrl ?? null,
  registrationUrlKey: null,
  guidebookUrl: first.guidebookUrl ?? null,
  ...cabangDateColumns(first),
  awardingAt: null,
  location: first.location ?? null,
  locationCity: first.locationCity ?? null,
});

const isBlank = (value: string | null): boolean => value === null || value.trim() === "";

/**
 * The request keys of the Lomba fields a repost still lacks before it may be published, in the
 * order the form shows them, so a refusal names first the field the poster meets first.
 */
export const findMissingLombaFields = (row: RepostRow): string[] => {
  const missing: string[] = [];
  if (row.title.trim().length < MIN_TITLE_LENGTH) missing.push("title");
  if (isBlank(row.organizerDisplayName) && isBlank(row.sourceAccount)) {
    missing.push("organizerDisplayName");
  }
  if (row.cabangFieldsMovedAt === null && row.registrationUrl === null) {
    missing.push("registrationUrl");
  }
  return missing;
};

/** Every request key a repost still lacks before it may be published, Lomba fields then each cabang. */
export const findMissingPublishFields = (
  row: RepostRow,
  categories: readonly RepostCabangInput[],
): string[] => [
  ...findMissingLombaFields(row),
  ...findMissingCategoryFields(categories, row.cabangFieldsMovedAt !== null),
];
