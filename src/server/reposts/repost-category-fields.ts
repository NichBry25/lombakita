import { COMPETITION_AUDIENCE_VALUES, normalizeAudience } from "@/lib/competitions/audiences";
import {
  validateCompetitionTimeline,
  type CompetitionTimelineField,
} from "@/lib/competitions/competition-timeline";
import { COMPETITION_LOCATION_VALUES } from "@/lib/competitions/locations";
import { COMPETITION_MODE_VALUES } from "@/lib/competitions/modes";
import { MAX_COMPETITION_TOPICS } from "@/lib/competitions/topics";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";
import { REPOST_VALUE_WORDS } from "@/lib/language/words/repost-value-words";
import {
  categoryFieldKey,
  feeWaveFieldKey,
  prizeRowFieldKey,
  REPOST_CATEGORY_FIELD_LABELS,
  REPOST_FEE_WAVE_FIELD_LABELS,
  REPOST_PRIZE_ROW_FIELD_LABELS,
} from "@/lib/reposts/repost-field-labels";
import {
  MAX_FEE_WAVE_NAME_LENGTH,
  MAX_HOSTED_FEE_WAVES,
  MAX_REGISTRATION_INSTRUCTIONS_LENGTH,
  MAX_REPOST_CABANG_DESCRIPTION_LENGTH,
  MAX_REPOST_CATEGORIES,
  MAX_REPOST_DESCRIPTION_LENGTH,
  MAX_REPOST_FEE_WAVES,
  MAX_REPOST_PLACE_LENGTH,
  MAX_REPOST_PRIZE_ROWS,
  MAX_REPOST_PRIZE_TEXT_LENGTH,
} from "@/lib/reposts/repost-limits";
import {
  holdsLinkOrPhoneNumber,
  holdsLinkOrPhoneNumberInPriceName,
  withoutUnseenNameCharacters,
} from "@/lib/reposts/repost-prize-text";
import { BOTH_MODE_MIN_SIZE } from "@/server/competitions/competition-core";
import {
  CompetitionTopicsInputError,
  parseCompetitionTopicsInput,
} from "@/server/competitions/competition-topics-core";
import {
  repostFeeBasisEnum,
  repostFeeStateEnum,
  type CompetitionAudience,
  type CompetitionLocation,
  type CompetitionMode,
  type CompetitionTopic,
} from "@/server/db/schema";
import {
  isBody,
  readChoice,
  readDate,
  readDateAndTime,
  readLink,
  readText,
  readWholeNumber,
  type Body,
  type DateAndTime,
  type FieldRef,
} from "@/server/reposts/repost-body-readers";
import { invalidRepostValue } from "@/server/reposts/repost-error";
import { placeHoldsLinkOrPhoneNumber } from "@/server/reposts/repost-place-contact";
import { holdsSharedHostAddress } from "@/server/reposts/repost-shared-hosts";
import { END_OF_DAY_WIB, START_OF_DAY_WIB, wibInstant } from "@/server/reposts/repost-wib";

export const MAX_CATEGORY_TITLE_LENGTH = 200;
const MAX_CABANG_SHORT_TEXT_LENGTH = 200;
const MAX_MONEY_AMOUNT = 9_999_999_999;
const MAX_TEAM_SIZE = 1000;

const SENTENCES = REPOST_VALUE_WORDS.id;

// A repost row holds a name, null when the post prints none. A hosted row has no name key.
export type RepostFeeWaveInput = { amount: number; endsOn: string | null; name?: string | null };

type SentFeeWave = Required<RepostFeeWaveInput>;

// Where a hosted cabang and a repost cabang are read differently.
type CabangRules = {
  maxDescriptionLength: number;
  maxFeeWaves: number;
  takesFeeWaveNames: boolean;
};

const HOSTED_CABANG_RULES: CabangRules = {
  maxDescriptionLength: MAX_REPOST_DESCRIPTION_LENGTH,
  maxFeeWaves: MAX_HOSTED_FEE_WAVES,
  takesFeeWaveNames: false,
};

const REPOST_CABANG_RULES: CabangRules = {
  maxDescriptionLength: MAX_REPOST_CABANG_DESCRIPTION_LENGTH,
  maxFeeWaves: MAX_REPOST_FEE_WAVES,
  takesFeeWaveNames: true,
};

export type RepostCategoryInput = {
  title: string;
  registrationEnd: DateAndTime | null;
  submissionDeadline: DateAndTime | null;
  audience: CompetitionAudience[];
  mode: CompetitionMode | null;
  minTeamSize: number | null;
  maxTeamSize: number | null;
  feeState: (typeof repostFeeStateEnum.enumValues)[number] | null;
  feeBasis: (typeof repostFeeBasisEnum.enumValues)[number] | null;
  feeWaves: RepostFeeWaveInput[];
  prizeTotalAmount: number | null;
  prizeFirstAmount: number | null;
  topics: CompetitionTopic[];
  description: string | null;
};

export type RepostPrizeRow = { title: string; description: string };

/** The values a repost cabang holds for itself. Each date is YYYY-MM-DD. */
export type RepostCabangOwnFields = {
  registrationUrl: string | null;
  registrationInstructions: string | null;
  guidebookUrl: string | null;
  guidebookFileId: string | null;
  registrationStartDate: string | null;
  eventStartDate: string | null;
  eventEndDate: string | null;
  resultAnnouncementDate: string | null;
  location: CompetitionLocation | null;
  locationCity: string | null;
  prizes: RepostPrizeRow[];
};

// A repost cabang may say that its post states no audience or no topic. The hosted reader and
// writer share RepostCategoryInput and never see these two flags, nor the cabang's own values. The
// own values are absent only on the stored cabang of an unmoved repost.
export type RepostCabangInput = RepostCategoryInput & {
  audienceNotStated: boolean;
  topicsNotStated: boolean;
} & Partial<RepostCabangOwnFields>;

type CabangDates = Pick<
  RepostCabangOwnFields,
  "registrationStartDate" | "eventStartDate" | "eventEndDate" | "resultAnnouncementDate"
>;

const instantOrNull = (date: string | null | undefined, time: string): Date | null =>
  date ? wibInstant(date, time) : null;

/** The WIB date of a stored instant, as YYYY-MM-DD. */
export const wibStampOrNull = (instant: Date | null): string | null =>
  instant === null ? null : formatWibDateStamp(instant);

// A format that is not known keeps the place.
export const placeHoldsCity = (location: CompetitionLocation | null): boolean =>
  location !== "online";

/** The instants the four dates of one cabang are stored as. */
export const cabangDateColumns = (dates: Partial<CabangDates>) => ({
  registrationStartAt: instantOrNull(dates.registrationStartDate, START_OF_DAY_WIB),
  eventStartAt: instantOrNull(dates.eventStartDate, START_OF_DAY_WIB),
  eventEndAt: instantOrNull(dates.eventEndDate, END_OF_DAY_WIB),
  resultAnnouncementAt: instantOrNull(dates.resultAnnouncementDate, START_OF_DAY_WIB),
});

type CategoryField = keyof typeof REPOST_CATEGORY_FIELD_LABELS;

const fieldRef = (position: number, field: CategoryField): FieldRef => ({
  key: categoryFieldKey(position, field),
  label: REPOST_CATEGORY_FIELD_LABELS[field],
});

const readTopics = (source: Body, position: number): CompetitionTopic[] => {
  const ref = fieldRef(position, "topics");
  try {
    return parseCompetitionTopicsInput(source.topics ?? []);
  } catch (error) {
    if (!(error instanceof CompetitionTopicsInputError)) throw error;
    if (error.code !== "competition_topics_too_many") {
      throw invalidRepostValue(ref.key, `${ref.label} bukan pilihan yang tersedia.`);
    }
    const sentence = SENTENCES.limited.too_many_topics(ref.label, MAX_COMPETITION_TOPICS);
    throw invalidRepostValue(ref.key, sentence, {
      reason: "too_many_topics",
      limit: MAX_COMPETITION_TOPICS,
    });
  }
};

const readAudience = (source: Body, position: number): CompetitionAudience[] => {
  const ref = fieldRef(position, "audience");
  const raw = source.audience ?? [];
  if (!Array.isArray(raw)) throw invalidRepostValue(ref.key, `${ref.label} harus berupa daftar.`);
  const known: readonly unknown[] = COMPETITION_AUDIENCE_VALUES;
  if (!raw.every((value) => known.includes(value))) {
    throw invalidRepostValue(ref.key, `${ref.label} bukan pilihan yang tersedia.`);
  }
  return normalizeAudience(raw as CompetitionAudience[]) ?? [];
};

const readPositiveAmount = (source: Body, position: number, field: CategoryField) => {
  const ref = fieldRef(position, field);
  const amount = readWholeNumber(source, field, ref, MAX_MONEY_AMOUNT);
  if (amount === 0) {
    throw invalidRepostValue(ref.key, SENTENCES.named.not_above_zero(ref.label), {
      reason: "not_above_zero",
    });
  }
  return amount;
};

// A text that keeps its line breaks and is stored as typed. A blank one is no value.
const readParagraph = (
  source: Body,
  position: number,
  field: "description" | "registrationInstructions",
  maxLength: number,
): string | null => {
  const raw = source[field];
  if (raw === null || raw === undefined) return null;
  const ref = fieldRef(position, field);
  if (typeof raw !== "string") throw invalidRepostValue(ref.key, `${ref.label} harus berupa teks.`);
  if (raw.length > maxLength) {
    const sentence = SENTENCES.limited.over_character_limit(ref.label, maxLength);
    throw invalidRepostValue(ref.key, sentence, {
      reason: "over_character_limit",
      limit: maxLength,
    });
  }
  return raw.trim() === "" ? null : raw;
};

const belowOneError = (ref: FieldRef) =>
  invalidRepostValue(ref.key, SENTENCES.named.below_one(ref.label), { reason: "below_one" });

const readTeamSizes = (
  source: Body,
  position: number,
  mode: CompetitionMode | null,
): Pick<RepostCategoryInput, "minTeamSize" | "maxTeamSize"> => {
  if (mode !== "team" && mode !== "both") return { minTeamSize: null, maxTeamSize: null };
  const minRef = fieldRef(position, "minTeamSize");
  const maxRef = fieldRef(position, "maxTeamSize");
  const minTeamSize = readWholeNumber(source, "minTeamSize", minRef, MAX_TEAM_SIZE);
  const maxTeamSize = readWholeNumber(source, "maxTeamSize", maxRef, MAX_TEAM_SIZE);
  if (minTeamSize === 0) throw belowOneError(minRef);
  if (maxTeamSize === 0) throw belowOneError(maxRef);
  if (minTeamSize !== null && maxTeamSize !== null && minTeamSize > maxTeamSize) {
    throw invalidRepostValue(minRef.key, SENTENCES.named.min_members_above_max(minRef.label), {
      reason: "min_members_above_max",
    });
  }
  return { minTeamSize, maxTeamSize };
};

/** True when a sent price name is no name: absent, or made of spaces and characters nobody sees. */
export const isBlankFeeWaveName = (raw: unknown): boolean => {
  if (raw === null || raw === undefined) return true;
  return typeof raw === "string" && withoutUnseenNameCharacters(raw) === "";
};

// Signed-in visitors read the name of a price.
const assertNoContactInFeeWaveName = (name: string, ref: FieldRef): void => {
  const visibleName = withoutUnseenNameCharacters(name);
  const holdsContact =
    holdsLinkOrPhoneNumberInPriceName(visibleName) || holdsSharedHostAddress(visibleName);
  if (!holdsContact) return;
  throw invalidRepostValue(ref.key, SENTENCES.fixed.price_name_holds_contact, {
    reason: "price_name_holds_contact",
  });
};

// The hosted reader refuses any name, also one nobody sees, so names are cleaned after that check.
const withVisibleName = (wave: SentFeeWave): SentFeeWave => {
  if (wave.name === null) return wave;
  const visibleName = withoutUnseenNameCharacters(wave.name);
  return { ...wave, name: visibleName === "" ? null : visibleName };
};

const readFeeWave = (
  raw: unknown,
  position: number,
  wave: number,
  rules: CabangRules,
): SentFeeWave => {
  const amountRef: FieldRef = {
    key: feeWaveFieldKey(position, wave, "amount"),
    label: REPOST_FEE_WAVE_FIELD_LABELS.amount,
  };
  const endsOnRef: FieldRef = {
    key: feeWaveFieldKey(position, wave, "endsOn"),
    label: REPOST_FEE_WAVE_FIELD_LABELS.endsOn,
  };
  const nameRef: FieldRef = {
    key: feeWaveFieldKey(position, wave, "name"),
    // A hosted cabang has no price name field, so its refusal names the price list.
    label: rules.takesFeeWaveNames
      ? REPOST_FEE_WAVE_FIELD_LABELS.name
      : REPOST_CATEGORY_FIELD_LABELS.feeWaves,
  };
  if (!isBody(raw)) {
    throw invalidRepostValue(
      amountRef.key,
      `${REPOST_CATEGORY_FIELD_LABELS.feeWaves} tidak valid.`,
    );
  }
  const amount = readWholeNumber(raw, "amount", amountRef, MAX_MONEY_AMOUNT);
  if (amount === null) {
    throw invalidRepostValue(amountRef.key, SENTENCES.named.fee_amount_missing(amountRef.label), {
      reason: "fee_amount_missing",
    });
  }
  const endsOn = readDate(raw, "endsOn", endsOnRef);
  const name = readText(raw, "name", nameRef, MAX_FEE_WAVE_NAME_LENGTH);
  // A hosted price takes no name at all and is refused for that instead.
  if (rules.takesFeeWaveNames && name !== null) assertNoContactInFeeWaveName(name, nameRef);
  return { amount, endsOn, name };
};

// The prices without a name are one price over time: the last of them is open-ended, so they cover
// the whole registration, end dates rise, and none falls after the cabang's close date.
const assertUnnamedFeeWavesInOrder = (
  waves: readonly SentFeeWave[],
  position: number,
  closeDate: string | null,
): void => {
  const placed = waves.map((wave, index) => ({ ...wave, index }));
  const unnamed = placed.filter((wave) => wave.name === null);
  let previousEnd: string | null = null;
  unnamed.forEach((wave, order) => {
    const endKey = feeWaveFieldKey(position, wave.index, "endsOn");
    if (order === unnamed.length - 1 && wave.endsOn !== null) {
      throw invalidRepostValue(
        endKey,
        "Gelombang terakhir tidak boleh punya tanggal akhir. Harga terakhir berlaku sampai pendaftaran cabang ditutup.",
      );
    }
    if (wave.endsOn === null) {
      if (order !== unnamed.length - 1) {
        throw invalidRepostValue(endKey, SENTENCES.fixed.wave_end_date_missing, {
          reason: "wave_end_date_missing",
        });
      }
      return;
    }
    if (previousEnd !== null && wave.endsOn <= previousEnd) {
      throw invalidRepostValue(endKey, SENTENCES.fixed.wave_end_dates_not_rising, {
        reason: "wave_end_dates_not_rising",
      });
    }
    if (closeDate !== null && wave.endsOn > closeDate) {
      throw invalidRepostValue(endKey, SENTENCES.fixed.wave_end_after_close, {
        reason: "wave_end_after_close",
      });
    }
    previousEnd = wave.endsOn;
  });
};

const assertNamedFeeWavesEndByClose = (
  waves: readonly SentFeeWave[],
  position: number,
  closeDate: string | null,
): void => {
  if (closeDate === null) return;
  const late = waves.findIndex(
    (wave) => wave.name !== null && wave.endsOn !== null && wave.endsOn > closeDate,
  );
  if (late === -1) return;
  const endKey = feeWaveFieldKey(position, late, "endsOn");
  throw invalidRepostValue(endKey, SENTENCES.fixed.wave_end_after_close, {
    reason: "wave_end_after_close",
  });
};

// What makes two named prices the same one. Null for a price without a name.
const namedPriceKeyOf = ({ name, endsOn }: SentFeeWave): string | null =>
  name === null ? null : JSON.stringify([name.toLowerCase(), endsOn]);

const assertNoRepeatedNamedFeeWave = (waves: readonly SentFeeWave[], position: number): void => {
  const keys = waves.map(namedPriceKeyOf);
  const repeated = keys.findIndex((key, index) => key !== null && keys.indexOf(key) < index);
  if (repeated === -1) return;
  const nameKey = feeWaveFieldKey(position, repeated, "name");
  throw invalidRepostValue(nameKey, SENTENCES.fixed.fee_wave_repeated, {
    reason: "fee_wave_repeated",
  });
};

const assertNoFeeWaveName = (waves: readonly SentFeeWave[], position: number): void => {
  const named = waves.findIndex((wave) => wave.name !== null);
  if (named === -1) return;
  throw invalidRepostValue(
    feeWaveFieldKey(position, named, "name"),
    `${REPOST_CATEGORY_FIELD_LABELS.feeWaves} tidak valid.`,
  );
};

const readFeeWaves = (
  source: Body,
  position: number,
  feeState: RepostCategoryInput["feeState"],
  closeDate: string | null,
  rules: CabangRules,
): RepostFeeWaveInput[] => {
  if (feeState !== "stated") return [];
  const ref = fieldRef(position, "feeWaves");
  const raw = source.feeWaves ?? [];
  if (!Array.isArray(raw)) throw invalidRepostValue(ref.key, `${ref.label} harus berupa daftar.`);
  if (raw.length === 0) {
    throw invalidRepostValue(ref.key, SENTENCES.fixed.fee_missing, { reason: "fee_missing" });
  }
  if (raw.length > rules.maxFeeWaves) {
    const sentence = SENTENCES.limited.too_many_fee_waves(ref.label, rules.maxFeeWaves);
    throw invalidRepostValue(ref.key, sentence, {
      reason: "too_many_fee_waves",
      limit: rules.maxFeeWaves,
    });
  }
  const sentWaves = raw.map((wave, index) => readFeeWave(wave, position, index, rules));
  if (!rules.takesFeeWaveNames) assertNoFeeWaveName(sentWaves, position);
  const waves = sentWaves.map(withVisibleName);
  assertUnnamedFeeWavesInOrder(waves, position, closeDate);
  assertNamedFeeWavesEndByClose(waves, position, closeDate);
  assertNoRepeatedNamedFeeWave(waves, position);
  if (rules.takesFeeWaveNames) return waves;
  return waves.map(({ amount, endsOn }) => ({ amount, endsOn }));
};

const readPrizes = (
  source: Body,
  position: number,
): Pick<RepostCategoryInput, "prizeTotalAmount" | "prizeFirstAmount"> => {
  const prizeTotalAmount = readPositiveAmount(source, position, "prizeTotalAmount");
  const prizeFirstAmount = readPositiveAmount(source, position, "prizeFirstAmount");
  if (
    prizeTotalAmount !== null &&
    prizeFirstAmount !== null &&
    prizeFirstAmount > prizeTotalAmount
  ) {
    const ref = fieldRef(position, "prizeFirstAmount");
    throw invalidRepostValue(ref.key, SENTENCES.named.first_prize_above_total(ref.label), {
      reason: "first_prize_above_total",
    });
  }
  return { prizeTotalAmount, prizeFirstAmount };
};

export const readCategory = (
  raw: unknown,
  position: number,
  rules: CabangRules = HOSTED_CABANG_RULES,
): RepostCategoryInput => {
  if (!isBody(raw)) {
    throw invalidRepostValue(categoryFieldKey(position, "title"), "Data lomba tidak valid.");
  }
  const mode = readChoice(raw, "mode", fieldRef(position, "mode"), COMPETITION_MODE_VALUES);
  const feeState = readChoice(
    raw,
    "feeState",
    fieldRef(position, "feeState"),
    repostFeeStateEnum.enumValues,
  );
  const feeBasis =
    feeState === "stated"
      ? readChoice(raw, "feeBasis", fieldRef(position, "feeBasis"), repostFeeBasisEnum.enumValues)
      : null;
  const registrationEnd = readDateAndTime(
    raw,
    "registrationEnd",
    fieldRef(position, "registrationEnd"),
  );

  return {
    title: readText(raw, "title", fieldRef(position, "title"), MAX_CATEGORY_TITLE_LENGTH) ?? "",
    registrationEnd,
    submissionDeadline: readDateAndTime(
      raw,
      "submissionDeadline",
      fieldRef(position, "submissionDeadline"),
    ),
    audience: readAudience(raw, position),
    mode,
    ...readTeamSizes(raw, position, mode),
    feeState,
    feeBasis,
    feeWaves: readFeeWaves(raw, position, feeState, registrationEnd?.date ?? null, rules),
    ...readPrizes(raw, position),
    topics: readTopics(raw, position),
    description: readParagraph(raw, position, "description", rules.maxDescriptionLength),
  };
};

const CABANG_DATE_FIELDS: Partial<Record<CompetitionTimelineField, keyof CabangDates>> = {
  eventStartAt: "eventStartDate",
  eventEndAt: "eventEndDate",
  resultAnnouncementAt: "resultAnnouncementDate",
};

// The only two orders a request can break, because a cabang is checked without its close.
const CABANG_DATE_ORDER_REASONS: Partial<
  Record<CompetitionTimelineField, "event_ends_before_start" | "results_before_event_end">
> = {
  eventEndAt: "event_ends_before_start",
  resultAnnouncementAt: "results_before_event_end",
};

// The cabang's close is left out of the order check. The result is checked as the end of its day,
// so results may be announced on the day the event ends.
export const assertCabangDatesInOrder = (dates: Partial<CabangDates>, position: number): void => {
  const [error] = validateCompetitionTimeline(
    {
      ...cabangDateColumns(dates),
      registrationEndAt: null,
      resultAnnouncementAt: instantOrNull(dates.resultAnnouncementDate, END_OF_DAY_WIB),
    },
    "id",
  );
  if (!error) return;
  const field = CABANG_DATE_FIELDS[error.field] ?? "eventStartDate";
  const reason = CABANG_DATE_ORDER_REASONS[error.field];
  throw invalidRepostValue(categoryFieldKey(position, field), error.message, reason && { reason });
};

const readCabangDates = (source: Body, position: number): CabangDates => {
  const readCabangDate = (key: keyof CabangDates) => readDate(source, key, fieldRef(position, key));
  return {
    registrationStartDate: readCabangDate("registrationStartDate"),
    eventStartDate: readCabangDate("eventStartDate"),
    eventEndDate: readCabangDate("eventEndDate"),
    resultAnnouncementDate: readCabangDate("resultAnnouncementDate"),
  };
};

const isBlankPrizeText = (raw: unknown): boolean =>
  raw === null || raw === undefined || (typeof raw === "string" && raw.trim() === "");

const assertNoContactInPrizeText = (text: string, ref: FieldRef): void => {
  if (!holdsLinkOrPhoneNumber(text)) return;
  throw invalidRepostValue(ref.key, SENTENCES.fixed.prize_holds_contact, {
    reason: "prize_holds_contact",
  });
};

const readPrizeRow = (raw: unknown, position: number, row: number): RepostPrizeRow => {
  const titleRef: FieldRef = {
    key: prizeRowFieldKey(position, row, "title"),
    label: REPOST_PRIZE_ROW_FIELD_LABELS.title,
  };
  const descriptionRef: FieldRef = {
    key: prizeRowFieldKey(position, row, "description"),
    label: REPOST_PRIZE_ROW_FIELD_LABELS.description,
  };
  if (!isBody(raw)) throw invalidRepostValue(titleRef.key, "Baris hadiah tidak valid.");
  if (isBlankPrizeText(raw.title)) {
    throw invalidRepostValue(titleRef.key, SENTENCES.fixed.prize_title_missing, {
      reason: "prize_title_missing",
    });
  }
  if (isBlankPrizeText(raw.description)) {
    throw invalidRepostValue(descriptionRef.key, SENTENCES.fixed.prize_description_missing, {
      reason: "prize_description_missing",
    });
  }
  const title = readText(raw, "title", titleRef, MAX_REPOST_PRIZE_TEXT_LENGTH) ?? "";
  const description =
    readText(raw, "description", descriptionRef, MAX_REPOST_PRIZE_TEXT_LENGTH) ?? "";
  assertNoContactInPrizeText(title, titleRef);
  assertNoContactInPrizeText(description, descriptionRef);
  return { title, description };
};

const readPrizeRows = (source: Body, position: number): RepostPrizeRow[] => {
  const ref = fieldRef(position, "prizes");
  const raw = source.prizes ?? [];
  if (!Array.isArray(raw)) throw invalidRepostValue(ref.key, `${ref.label} harus berupa daftar.`);
  if (raw.length > MAX_REPOST_PRIZE_ROWS) {
    const sentence = SENTENCES.limited.too_many_prize_rows(ref.label, MAX_REPOST_PRIZE_ROWS);
    throw invalidRepostValue(ref.key, sentence, {
      reason: "too_many_prize_rows",
      limit: MAX_REPOST_PRIZE_ROWS,
    });
  }
  return raw.map((row, index) => readPrizeRow(row, position, index));
};

// The text stays absent when the request sends no key for it, so a save can tell that apart from a
// text that was emptied.
type ReadCabangOwnValues = Omit<RepostCabangOwnFields, "registrationInstructions"> &
  Partial<Pick<RepostCabangOwnFields, "registrationInstructions">>;

// A repost text is stored without spaces and line breaks at both ends. The hosted reader shares
// readParagraph and stores a text as typed, so the ends are cut here and not there.
const withoutOuterWhitespace = (text: string | null): string | null => text?.trim() ?? null;

const readSentInstructions = (
  source: Body,
  position: number,
): Partial<Pick<RepostCabangOwnFields, "registrationInstructions">> => {
  if (source.registrationInstructions === undefined) return {};
  const registrationInstructions = readParagraph(
    source,
    position,
    "registrationInstructions",
    MAX_REGISTRATION_INSTRUCTIONS_LENGTH,
  );
  return { registrationInstructions: withoutOuterWhitespace(registrationInstructions) };
};

const assertNoContactInPlace = (place: string, ref: FieldRef): void => {
  if (!placeHoldsLinkOrPhoneNumber(place)) return;
  throw invalidRepostValue(ref.key, SENTENCES.fixed.place_holds_contact, {
    reason: "place_holds_contact",
  });
};

// The place is kept while the format is not known. An online competition has none.
const readPlace = (
  source: Body,
  position: number,
  location: CompetitionLocation | null,
): string | null => {
  const { venueLabel } = REPOST_FORM_WORDS.id.branches;
  const ref = { ...fieldRef(position, "locationCity"), label: venueLabel };
  const place = readText(source, "locationCity", ref, MAX_REPOST_PLACE_LENGTH);
  if (place === null) return null;
  if (!placeHoldsCity(location)) {
    throw invalidRepostValue(ref.key, SENTENCES.fixed.online_has_no_place, {
      reason: "online_has_no_place",
    });
  }
  assertNoContactInPlace(place, ref);
  return place;
};

const readCabangOwnValues = (source: Body, position: number): ReadCabangOwnValues => {
  const readCabangLink = (key: "registrationUrl" | "guidebookUrl") =>
    readLink(source, key, fieldRef(position, key));
  const guidebookFileRef = fieldRef(position, "guidebookFileId");
  const dates = readCabangDates(source, position);
  assertCabangDatesInOrder(dates, position);
  const location = readChoice(
    source,
    "location",
    fieldRef(position, "location"),
    COMPETITION_LOCATION_VALUES,
  );

  return {
    registrationUrl: readCabangLink("registrationUrl"),
    ...readSentInstructions(source, position),
    guidebookUrl: readCabangLink("guidebookUrl"),
    guidebookFileId: readText(
      source,
      "guidebookFileId",
      guidebookFileRef,
      MAX_CABANG_SHORT_TEXT_LENGTH,
    ),
    ...dates,
    location,
    locationCity: readPlace(source, position, location),
    prizes: readPrizeRows(source, position),
  };
};

// A cabang that carries no flag reads as false.
const readAudienceNotStated = (source: Body, ref: FieldRef): boolean => {
  const raw = source.audienceNotStated;
  if (raw === undefined) return false;
  if (typeof raw !== "boolean") throw invalidRepostValue(ref.key, "Audiens tidak valid.");
  return raw;
};

const isOpenToPersonOrTeam = (raw: unknown): raw is Body => isBody(raw) && raw.mode === "both";

// One person may enter such a cabang, so its smallest size is fixed and a sent one is not read.
const withoutSentSmallestSize = (raw: unknown): unknown =>
  isOpenToPersonOrTeam(raw) ? { ...raw, minTeamSize: null } : raw;

/**
 * One repost cabang of a request: the shared fields, the audience flag, then its own values. The
 * topics flag reads as false, because the save sets it from the topics. A cabang open to one person
 * or a team has the smallest team size 1.
 */
export const readRepostCategory = (raw: unknown, position: number): RepostCabangInput => {
  const shared = withoutSentSmallestSize(raw);
  const category = readCategory(shared, position, REPOST_CABANG_RULES);
  const source = raw as Body;
  const audienceRef = fieldRef(position, "audience");
  const audienceNotStated = readAudienceNotStated(source, audienceRef);
  if (audienceNotStated && category.audience.length > 0) {
    throw invalidRepostValue(audienceRef.key, SENTENCES.fixed.audience_and_not_stated, {
      reason: "audience_and_not_stated",
    });
  }
  return {
    ...category,
    minTeamSize: category.mode === "both" ? BOTH_MODE_MIN_SIZE : category.minTeamSize,
    description: withoutOuterWhitespace(category.description),
    audienceNotStated,
    topicsNotStated: false,
    ...readCabangOwnValues(source, position),
  };
};

/** The cabang list of a request, each one checked against itself. Whether it is complete is a later question. */
export const readCategories = (raw: unknown): RepostCabangInput[] => {
  if (!Array.isArray(raw)) {
    throw invalidRepostValue("categories", "Daftar lomba tidak valid.");
  }
  if (raw.length > MAX_REPOST_CATEGORIES) {
    const sentence = SENTENCES.limited.too_many_branches("categories", MAX_REPOST_CATEGORIES);
    throw invalidRepostValue("categories", sentence, {
      reason: "too_many_branches",
      limit: MAX_REPOST_CATEGORIES,
    });
  }
  return raw.map(readRepostCategory);
};

/** True when a cabang says how to register: with a sign-up link or with a text. */
export const holdsSignUpPath = (
  cabang: Partial<Pick<RepostCabangOwnFields, "registrationUrl" | "registrationInstructions">>,
): boolean => Boolean(cabang.registrationUrl || cabang.registrationInstructions);

/**
 * The request keys a published repost still lacks in its cabang list. No cabang is asked for a
 * sign-up path while the values stand on the repost row, whose own sign-up link counts for every
 * cabang, or when the caller does not ask for one.
 */
export const findMissingCategoryFields = (
  categories: readonly RepostCabangInput[],
  asksEachCabangForSignUpPath: boolean,
): string[] => {
  if (categories.length === 0 || categories.length > MAX_REPOST_CATEGORIES) return ["categories"];
  const missing: string[] = [];
  categories.forEach((category, position) => {
    if (category.title.trim() === "") missing.push(categoryFieldKey(position, "title"));
    if (category.registrationEnd === null) {
      missing.push(categoryFieldKey(position, "registrationEnd"));
    }
    if (category.audience.length === 0 && !category.audienceNotStated) {
      missing.push(categoryFieldKey(position, "audience"));
    }
    if (category.feeState === null) missing.push(categoryFieldKey(position, "feeState"));
    if (category.feeState === "stated" && category.feeWaves.length === 0) {
      missing.push(categoryFieldKey(position, "feeWaves"));
    }
    if (asksEachCabangForSignUpPath && !holdsSignUpPath(category)) {
      missing.push(categoryFieldKey(position, "registrationUrl"));
    }
  });
  return missing;
};

export const closeInstantOf = (close: DateAndTime): Date =>
  wibInstant(close.date, close.time ?? END_OF_DAY_WIB);

export type RepostClose = { at: Date; hasTime: boolean };

/** The latest cabang close and its has-time flag, the first in order on a tie. Null with no close. */
export const latestCategoryClose = (
  categories: readonly RepostCategoryInput[],
): RepostClose | null => {
  let latest: RepostClose | null = null;
  for (const category of categories) {
    if (category.registrationEnd === null) continue;
    const at = closeInstantOf(category.registrationEnd);
    if (latest === null || at.getTime() > latest.at.getTime()) {
      latest = { at, hasTime: category.registrationEnd.time !== null };
    }
  }
  return latest;
};
