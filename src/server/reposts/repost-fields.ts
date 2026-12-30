import { toDialDigits } from "@/lib/competitions/organizer-contact";
import { REPOST_VALUE_WORDS } from "@/lib/language/words/repost-value-words";
import { REPOST_FIELD_LABELS } from "@/lib/reposts/repost-field-labels";
import { MAX_REPOST_CONTACTS } from "@/lib/reposts/repost-limits";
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
import { invalidRepostValue, outdatedPageError } from "@/server/reposts/repost-error";
import {
  readRepostGuidebooks,
  type RepostGuidebookInput,
} from "@/server/reposts/repost-guidebook-list";
import { repostLinkKey } from "@/server/reposts/repost-link-key";
import { readRepostStages, type RepostStageInput } from "@/server/reposts/repost-stages";

export type RepostRow = typeof competitions.$inferSelect;
export type RepostPatch = Partial<typeof competitions.$inferInsert>;

const MIN_TITLE_LENGTH = 5;
const MAX_TITLE_LENGTH = 200;
const MAX_SHORT_TEXT_LENGTH = 200;
const MAX_CONTACT_NAME_LENGTH = 100;
const MAX_CONTACT_ROLE_LENGTH = 100;

const SENTENCES = REPOST_VALUE_WORDS.id;

export type RepostContactInput = { name: string; phone: string | null; roleLabel: string | null };

export type RepostInput = {
  title?: string;
  organizerDisplayName?: string | null;
  organizerWebsiteUrl?: string | null;
  // True when a person typed the website of this save.
  organizerWebsiteTyped?: boolean;
  originalPostUrl?: string | null;
  sourcePlatform?: RepostRow["sourcePlatform"];
  sourcePlatformOther?: string | null;
  sourceAccount?: string | null;
  sourceTakenOn?: string | null;
  contacts?: RepostContactInput[];
  categories?: RepostCabangInput[];
  guidebooks?: RepostGuidebookInput[];
  stages?: RepostStageInput[];
};

type LombaField = keyof typeof REPOST_FIELD_LABELS;

const refOf = (field: LombaField): FieldRef => ({ key: field, label: REPOST_FIELD_LABELS[field] });

const readContact = (raw: unknown): RepostContactInput => {
  const ref = refOf("contacts");
  if (!isBody(raw)) throw invalidRepostValue(ref.key, "Kontak tidak valid.");
  const name = readText(raw, "name", ref, MAX_CONTACT_NAME_LENGTH);
  if (name === null) {
    throw invalidRepostValue(ref.key, SENTENCES.fixed.contact_name_missing, {
      reason: "contact_name_missing",
    });
  }
  const phoneText = readText(raw, "phone", ref, 40);
  const phone = phoneText === null ? null : toDialDigits(phoneText);
  if (phoneText !== null && phone === null) {
    throw invalidRepostValue(ref.key, SENTENCES.fixed.contact_phone_not_valid, {
      reason: "contact_phone_not_valid",
    });
  }
  return { name, phone, roleLabel: readText(raw, "roleLabel", ref, MAX_CONTACT_ROLE_LENGTH) };
};

const readContacts = (body: Body): RepostContactInput[] => {
  const ref = refOf("contacts");
  const raw = body.contacts;
  if (!Array.isArray(raw)) throw invalidRepostValue(ref.key, "Kontak harus berupa daftar.");
  if (raw.length > MAX_REPOST_CONTACTS) {
    const sentence = SENTENCES.limited.too_many_contacts(ref.label, MAX_REPOST_CONTACTS);
    throw invalidRepostValue(ref.key, sentence, {
      reason: "too_many_contacts",
      limit: MAX_REPOST_CONTACTS,
    });
  }
  return raw.map(readContact);
};

const readTitle = (body: Body): string => {
  const ref = refOf("title");
  const raw = body.title;
  if (typeof raw !== "string") throw invalidRepostValue(ref.key, `${ref.label} harus teks.`);
  const trimmed = raw.trim();
  if (trimmed.length > MAX_TITLE_LENGTH) {
    const sentence = SENTENCES.limited.over_character_limit(ref.label, MAX_TITLE_LENGTH);
    throw invalidRepostValue(ref.key, sentence, {
      reason: "over_character_limit",
      limit: MAX_TITLE_LENGTH,
    });
  }
  return trimmed;
};

const readWebsiteTyped = (body: Body): boolean => {
  const raw = body.organizerWebsiteTyped;
  const saysTypedWithoutWebsite = raw === true && !("organizerWebsiteUrl" in body);
  if (typeof raw === "boolean" && !saysTypedWithoutWebsite) return raw;
  const sentence = SENTENCES.notValid(SENTENCES.fieldNames.websiteUrl);
  throw invalidRepostValue("organizerWebsiteTyped", sentence);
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
  organizerWebsiteTyped: readWebsiteTyped,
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
  contacts: readContacts,
  categories: (body) => readCategories(body.categories),
  guidebooks: (body) => readRepostGuidebooks(body.guidebooks),
  stages: (body) => readRepostStages(body.stages),
};

// A page opened before each cabang held its own values sends these keys. Dropping them in silence
// would lose what was typed, so the request is refused.
const OLD_PAGE_LOMBA_KEYS = [
  "registrationUrl",
  "guidebookUrl",
  "registrationStartDate",
  "eventStartDate",
  "eventEndDate",
  "resultAnnouncementDate",
  "awardingDate",
  "location",
  "locationCity",
  "description",
];
const OLD_PAGE_CABANG_KEYS = ["prizeTotalAmount", "prizeFirstAmount", "topicsNotStated"];

const assertNoOldPageKeys = (body: Body): void => {
  const sendsOldLombaKey = OLD_PAGE_LOMBA_KEYS.some((key) => key in body);
  const categories = Array.isArray(body.categories) ? body.categories : [];
  const sendsOldCabangKey = categories.some(
    (cabang) => isBody(cabang) && OLD_PAGE_CABANG_KEYS.some((key) => key in cabang),
  );
  if (sendsOldLombaKey || sendsOldCabangKey) throw outdatedPageError();
};

// The guidebooks of a repost stand in one list, so only an outdated page sends one on a cabang.
const assertNoOldGuidebookOnCabang = (input: RepostInput): void => {
  const sendsOldGuidebook = input.categories?.some(
    (cabang) => cabang.guidebookUrl || cabang.guidebookFileId,
  );
  if (sendsOldGuidebook) throw outdatedPageError();
};

export const parseRepostInput = (value: unknown): RepostInput => {
  if (!isBody(value)) throw invalidRepostValue("body", "Isi permintaan harus berupa objek JSON.");
  assertNoOldPageKeys(value);
  const input: Record<string, unknown> = {};
  for (const field of Object.keys(FIELD_READERS) as (keyof RepostInput)[]) {
    if (field in value) input[field] = FIELD_READERS[field](value);
  }
  assertNoOldGuidebookOnCabang(input as RepostInput);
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
  return patch;
};

// The column that checks of the table tie to a neighbour column, settled on the merged row so a
// partial save cannot leave a pair half written.
const settlePairedColumns = (merged: RepostRow): RepostPatch => {
  const settled: RepostPatch = {};
  if (merged.sourcePlatform === "other") {
    if (merged.sourcePlatformOther === null) {
      throw invalidRepostValue("sourcePlatformOther", SENTENCES.fixed.platform_name_missing, {
        reason: "platform_name_missing",
      });
    }
  } else {
    settled.sourcePlatformOther = null;
  }
  return settled;
};

// The website as a person typed it, on the merged row. Only a staff repost the reader did not make
// holds one. A save that says nothing about typing keeps the stored address.
const typedWebsiteOf = (merged: RepostRow, sentTyped: boolean | undefined): string | null => {
  const mayHoldOne =
    merged.channel === "staff_repost" && merged.repostOrigin !== "instagram_worker";
  if (!mayHoldOne || merged.organizerWebsiteUrl === null) return null;
  if (sentTyped === undefined) return merged.organizerWebsiteTypedUrl ?? null;
  return sentTyped ? merged.organizerWebsiteUrl : null;
};

const typedWebsiteColumns = (
  current: RepostRow,
  merged: RepostRow,
  input: RepostInput,
): RepostPatch => {
  const typedUrl = typedWebsiteOf(merged, input.organizerWebsiteTyped);
  if (typedUrl === (current.organizerWebsiteTypedUrl ?? null)) return {};
  return { organizerWebsiteTypedUrl: typedUrl };
};

/** The columns a save writes, with the pairs the table checks settled against the stored row. */
export const buildRepostPatch = (current: RepostRow, input: RepostInput): RepostPatch => {
  const direct: RepostPatch = { ...plainColumns(input), ...linkColumns(input) };
  const merged = { ...current, ...direct } as RepostRow;
  return {
    ...direct,
    ...settlePairedColumns(merged),
    ...typedWebsiteColumns(current, merged, input),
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
