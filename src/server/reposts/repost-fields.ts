import { COMPETITION_AUDIENCE_VALUES, normalizeAudience } from "@/lib/competitions/audiences";
import { MAX_REPOST_CONTACTS, MAX_REPOST_DESCRIPTION_LENGTH } from "@/lib/reposts/repost-limits";
import { toDialDigits } from "@/lib/competitions/organizer-contact";
import {
  validateCompetitionTimeline,
  type CompetitionTimelineField,
} from "@/lib/competitions/competition-timeline";
import { COMPETITION_LOCATION_VALUES } from "@/lib/competitions/locations";
import { COMPETITION_MODE_VALUES } from "@/lib/competitions/modes";
import {
  CompetitionTopicsInputError,
  parseCompetitionTopicsInput,
} from "@/server/competitions/competition-topics-core";
import {
  competitions,
  repostFeeBasisEnum,
  repostFeeStateEnum,
  repostSourcePlatformEnum,
  type CompetitionAudience,
  type CompetitionTopic,
} from "@/server/db/schema";
import { invalidRepostValue } from "@/server/reposts/repost-error";
import { cleanRepostLink, repostLinkKey } from "@/server/reposts/repost-link-key";
import {
  END_OF_DAY_WIB,
  isCalendarDate,
  isClockTime,
  START_OF_DAY_WIB,
  wibInstant,
} from "@/server/reposts/repost-wib";

export type RepostRow = typeof competitions.$inferSelect;
export type RepostPatch = Partial<typeof competitions.$inferInsert>;

const MIN_TITLE_LENGTH = 5;
const MAX_TITLE_LENGTH = 200;
const MAX_SHORT_TEXT_LENGTH = 200;
const MAX_CONTACT_NAME_LENGTH = 100;
const MAX_CONTACT_ROLE_LENGTH = 100;
const MAX_MONEY_AMOUNT = 9_999_999_999;
const MAX_TEAM_SIZE = 1000;
const MAX_URL_LENGTH = 2048;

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
  registrationEnd?: { date: string; time: string | null } | null;
  eventStartDate?: string | null;
  eventEndDate?: string | null;
  resultAnnouncementDate?: string | null;
  topics?: CompetitionTopic[];
  audience?: CompetitionAudience[];
  mode?: RepostRow["mode"];
  minTeamSize?: number | null;
  maxTeamSize?: number | null;
  location?: RepostRow["location"];
  locationCity?: string | null;
  feeState?: RepostRow["repostFeeState"];
  feeAmount?: number | null;
  feeBasis?: RepostRow["repostFeeBasis"];
  prizeTotalAmount?: number | null;
  firstPlaceAmount?: number | null;
  posterR2Key?: string | null;
  description?: string;
  contacts?: RepostContactInput[];
};

type Body = Record<string, unknown>;

const isBody = (value: unknown): value is Body =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const readText = (body: Body, field: string, maxLength: number): string | null => {
  const raw = body[field];
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "string") throw invalidRepostValue(field, `${field} harus berupa teks.`);
  const trimmed = raw.trim();
  if (trimmed.length > maxLength) {
    throw invalidRepostValue(field, `${field} terlalu panjang. Maksimal ${maxLength} karakter.`);
  }
  return trimmed === "" ? null : trimmed;
};

const readLink = (body: Body, field: string): string | null => {
  const text = readText(body, field, MAX_URL_LENGTH);
  if (text === null) return null;
  const link = cleanRepostLink(text);
  if (link === null) throw invalidRepostValue(field, "Tautan harus diawali http:// atau https://.");
  return link;
};

const readDate = (body: Body, field: string): string | null => {
  const text = readText(body, field, 10);
  if (text === null) return null;
  if (!isCalendarDate(text)) throw invalidRepostValue(field, "Tanggal tidak valid.");
  return text;
};

const readWholeNumber = (body: Body, field: string, max: number): number | null => {
  const raw = body[field];
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0 || raw > max) {
    throw invalidRepostValue(field, `${field} harus berupa bilangan bulat yang valid.`);
  }
  return raw;
};

const readChoice = <T extends string>(
  body: Body,
  field: string,
  allowed: readonly T[],
): T | null => {
  const raw = body[field];
  if (raw === null || raw === undefined || raw === "") return null;
  const choice = allowed.find((candidate) => candidate === raw);
  if (choice === undefined) {
    throw invalidRepostValue(field, `${field} bukan pilihan yang tersedia.`);
  }
  return choice;
};

const readRegistrationEnd = (body: Body): RepostInput["registrationEnd"] => {
  const raw = body.registrationEnd;
  if (raw === null || raw === undefined) return null;
  if (!isBody(raw)) throw invalidRepostValue("registrationEnd", "Tanggal tutup tidak valid.");
  const date = readDate(raw, "date");
  if (date === null) return null;
  const time = readText(raw, "time", 5);
  if (time !== null && !isClockTime(time)) {
    throw invalidRepostValue("registrationEnd", "Jam tutup tidak valid.");
  }
  return { date, time };
};

const readTopics = (body: Body): CompetitionTopic[] => {
  try {
    return parseCompetitionTopicsInput(body.topics);
  } catch (error) {
    if (error instanceof CompetitionTopicsInputError) {
      throw invalidRepostValue("topics", error.message);
    }
    throw error;
  }
};

const readAudience = (body: Body): CompetitionAudience[] => {
  const raw = body.audience;
  if (!Array.isArray(raw)) throw invalidRepostValue("audience", "audience harus berupa daftar.");
  const known = COMPETITION_AUDIENCE_VALUES as readonly unknown[];
  if (!raw.every((value) => known.includes(value))) {
    throw invalidRepostValue("audience", "Audiens bukan pilihan yang tersedia.");
  }
  return raw as CompetitionAudience[];
};

const readContact = (raw: unknown): RepostContactInput => {
  if (!isBody(raw)) throw invalidRepostValue("contacts", "Kontak tidak valid.");
  const name = readText(raw, "name", MAX_CONTACT_NAME_LENGTH);
  if (name === null) throw invalidRepostValue("contacts", "Nama kontak wajib diisi.");
  const phoneText = readText(raw, "phone", 40);
  const phone = phoneText === null ? null : toDialDigits(phoneText);
  if (phoneText !== null && phone === null) {
    throw invalidRepostValue("contacts", "Nomor telepon kontak tidak valid.");
  }
  return { name, phone, roleLabel: readText(raw, "roleLabel", MAX_CONTACT_ROLE_LENGTH) };
};

const readContacts = (body: Body): RepostContactInput[] => {
  const raw = body.contacts;
  if (!Array.isArray(raw)) throw invalidRepostValue("contacts", "contacts harus berupa daftar.");
  if (raw.length > MAX_REPOST_CONTACTS) {
    throw invalidRepostValue("contacts", `Maksimal ${MAX_REPOST_CONTACTS} kontak.`);
  }
  return raw.map(readContact);
};

const readDescription = (body: Body): string => {
  const raw = body.description;
  if (typeof raw !== "string") throw invalidRepostValue("description", "Deskripsi harus teks.");
  if (raw.length > MAX_REPOST_DESCRIPTION_LENGTH) {
    throw invalidRepostValue(
      "description",
      `Deskripsi maksimal ${MAX_REPOST_DESCRIPTION_LENGTH} karakter.`,
    );
  }
  return raw;
};

const readTitle = (body: Body): string => {
  const raw = body.title;
  if (typeof raw !== "string") throw invalidRepostValue("title", "Judul harus teks.");
  const trimmed = raw.trim();
  if (trimmed.length > MAX_TITLE_LENGTH) {
    throw invalidRepostValue("title", `Judul maksimal ${MAX_TITLE_LENGTH} karakter.`);
  }
  return trimmed;
};

type FieldReader<K extends keyof RepostInput> = (body: Body) => RepostInput[K];

// One reader per field. A key the body does not carry is left out of the input, so a save of a
// few fields never clears the others.
const FIELD_READERS: { [K in keyof RepostInput]-?: FieldReader<K> } = {
  title: readTitle,
  organizerDisplayName: (body) => readText(body, "organizerDisplayName", MAX_SHORT_TEXT_LENGTH),
  organizerWebsiteUrl: (body) => readLink(body, "organizerWebsiteUrl"),
  originalPostUrl: (body) => readLink(body, "originalPostUrl"),
  sourcePlatform: (body) => readChoice(body, "sourcePlatform", repostSourcePlatformEnum.enumValues),
  sourcePlatformOther: (body) => readText(body, "sourcePlatformOther", MAX_SHORT_TEXT_LENGTH),
  sourceAccount: (body) => readText(body, "sourceAccount", MAX_SHORT_TEXT_LENGTH),
  sourceTakenOn: (body) => readDate(body, "sourceTakenOn"),
  registrationUrl: (body) => readLink(body, "registrationUrl"),
  guidebookUrl: (body) => readLink(body, "guidebookUrl"),
  registrationStartDate: (body) => readDate(body, "registrationStartDate"),
  registrationEnd: readRegistrationEnd,
  eventStartDate: (body) => readDate(body, "eventStartDate"),
  eventEndDate: (body) => readDate(body, "eventEndDate"),
  resultAnnouncementDate: (body) => readDate(body, "resultAnnouncementDate"),
  topics: readTopics,
  audience: readAudience,
  mode: (body) => readChoice(body, "mode", COMPETITION_MODE_VALUES),
  minTeamSize: (body) => readWholeNumber(body, "minTeamSize", MAX_TEAM_SIZE),
  maxTeamSize: (body) => readWholeNumber(body, "maxTeamSize", MAX_TEAM_SIZE),
  location: (body) => readChoice(body, "location", COMPETITION_LOCATION_VALUES),
  locationCity: (body) => readText(body, "locationCity", MAX_SHORT_TEXT_LENGTH),
  feeState: (body) => readChoice(body, "feeState", repostFeeStateEnum.enumValues),
  feeAmount: (body) => readWholeNumber(body, "feeAmount", MAX_MONEY_AMOUNT),
  feeBasis: (body) => readChoice(body, "feeBasis", repostFeeBasisEnum.enumValues),
  prizeTotalAmount: (body) => readWholeNumber(body, "prizeTotalAmount", MAX_MONEY_AMOUNT),
  firstPlaceAmount: (body) => readWholeNumber(body, "firstPlaceAmount", MAX_MONEY_AMOUNT),
  posterR2Key: (body) => readText(body, "posterR2Key", MAX_URL_LENGTH),
  description: readDescription,
  contacts: readContacts,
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

const registrationEndColumns = (input: RepostInput): RepostPatch => {
  if (!has(input, "registrationEnd")) return {};
  const end = input.registrationEnd ?? null;
  if (end === null) return { registrationEndAt: null, registrationEndHasTime: null };
  const hasTime = end.time !== null;
  return {
    registrationEndAt: wibInstant(end.date, end.time ?? END_OF_DAY_WIB),
    registrationEndHasTime: hasTime,
  };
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
  if (has(input, "mode")) patch.mode = input.mode;
  if (has(input, "minTeamSize")) patch.minTeamSize = input.minTeamSize;
  if (has(input, "maxTeamSize")) patch.maxTeamSize = input.maxTeamSize;
  if (has(input, "location")) patch.location = input.location;
  if (has(input, "locationCity")) patch.locationCity = input.locationCity;
  if (has(input, "feeState")) patch.repostFeeState = input.feeState;
  if (has(input, "feeAmount")) patch.repostFeeAmount = input.feeAmount;
  if (has(input, "feeBasis")) patch.repostFeeBasis = input.feeBasis;
  if (has(input, "prizeTotalAmount")) {
    const total = input.prizeTotalAmount ?? null;
    patch.prizeTotalAmount = total === null ? null : String(total);
  }
  if (has(input, "posterR2Key")) patch.posterR2Key = input.posterR2Key;
  if (has(input, "description")) patch.description = input.description;
  if (has(input, "audience")) patch.audience = normalizeAudience(input.audience ?? []);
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

  if (merged.repostFeeState === "stated") {
    if (merged.repostFeeAmount === null || merged.repostFeeAmount <= 0) {
      throw invalidRepostValue("feeAmount", "Isi biaya dalam rupiah lebih dari nol.");
    }
    if (merged.repostFeeBasis === null) {
      throw invalidRepostValue("feeBasis", "Pilih biaya per orang atau per tim.");
    }
  } else {
    settled.repostFeeAmount = null;
    settled.repostFeeBasis = null;
  }

  if (merged.location === "online") settled.locationCity = null;
  return settled;
};

const TIMELINE_INPUT_FIELDS: Record<CompetitionTimelineField, string> = {
  registrationStartAt: "registrationStartDate",
  registrationEndAt: "registrationEnd",
  eventStartAt: "eventStartDate",
  eventEndAt: "eventEndDate",
  resultAnnouncementAt: "resultAnnouncementDate",
};

const assertTimelineInOrder = (merged: RepostRow): void => {
  const [error] = validateCompetitionTimeline({
    registrationStartAt: merged.registrationStartAt,
    registrationEndAt: merged.registrationEndAt,
    eventStartAt: merged.eventStartAt,
    eventEndAt: merged.eventEndAt,
    resultAnnouncementAt: merged.resultAnnouncementAt,
  });
  if (error) throw invalidRepostValue(TIMELINE_INPUT_FIELDS[error.field], error.message);
};

const assertTeamSizesInOrder = (merged: RepostRow): void => {
  const { minTeamSize, maxTeamSize } = merged;
  if (minTeamSize !== null && maxTeamSize !== null && minTeamSize > maxTeamSize) {
    throw invalidRepostValue("minTeamSize", "Anggota minimum tidak boleh melebihi maksimum.");
  }
};

/** The columns a save writes, with the pairs the table checks settled against the stored row. */
export const buildRepostPatch = (current: RepostRow, input: RepostInput): RepostPatch => {
  const direct: RepostPatch = {
    ...plainColumns(input),
    ...linkColumns(input),
    ...registrationEndColumns(input),
    ...timelineColumns(input),
  };
  const merged = { ...current, ...direct } as RepostRow;
  assertTimelineInOrder(merged);
  assertTeamSizesInOrder(merged);
  return { ...direct, ...settlePairedColumns(merged), updatedAt: new Date() };
};

const isBlank = (value: string | null): boolean => value === null || value.trim() === "";

/** The input field names a repost still lacks before it may be published. */
export const findMissingPublishFields = (row: RepostRow, topicCount: number): string[] => {
  const missing: string[] = [];
  if (row.title.trim().length < MIN_TITLE_LENGTH) missing.push("title");
  if (isBlank(row.organizerDisplayName)) missing.push("organizerDisplayName");
  if (row.sourcePlatform === null) missing.push("sourcePlatform");
  if (row.sourcePlatform !== "whatsapp" && row.originalPostUrl === null) {
    missing.push("originalPostUrl");
  }
  if (isBlank(row.sourceAccount)) missing.push("sourceAccount");
  if (row.sourceTakenOn === null) missing.push("sourceTakenOn");
  if (row.registrationUrl === null) missing.push("registrationUrl");
  if (row.registrationEndAt === null || row.registrationEndHasTime === null) {
    missing.push("registrationEnd");
  }
  if (topicCount < 1 || topicCount > 5) missing.push("topics");
  if (row.audience === null || row.audience.length === 0) missing.push("audience");
  if (row.mode === null) missing.push("mode");
  if (row.location === null) missing.push("location");
  if (row.location !== null && row.location !== "online" && isBlank(row.locationCity)) {
    missing.push("locationCity");
  }
  if (row.repostFeeState === null) missing.push("feeState");
  if (isBlank(row.posterR2Key)) missing.push("posterR2Key");
  return missing;
};
