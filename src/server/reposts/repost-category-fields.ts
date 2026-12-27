import { COMPETITION_AUDIENCE_VALUES, normalizeAudience } from "@/lib/competitions/audiences";
import { COMPETITION_MODE_VALUES } from "@/lib/competitions/modes";
import { MAX_COMPETITION_TOPICS } from "@/lib/competitions/topics";
import { REPOST_VALUE_WORDS } from "@/lib/language/words/repost-value-words";
import {
  categoryFieldKey,
  feeWaveFieldKey,
  REPOST_CATEGORY_FIELD_LABELS,
  REPOST_FEE_WAVE_FIELD_LABELS,
} from "@/lib/reposts/repost-field-labels";
import {
  MAX_REPOST_CATEGORIES,
  MAX_REPOST_DESCRIPTION_LENGTH,
  MAX_REPOST_FEE_WAVES,
} from "@/lib/reposts/repost-limits";
import {
  CompetitionTopicsInputError,
  parseCompetitionTopicsInput,
} from "@/server/competitions/competition-topics-core";
import {
  repostFeeBasisEnum,
  repostFeeStateEnum,
  type CompetitionAudience,
  type CompetitionMode,
  type CompetitionTopic,
} from "@/server/db/schema";
import {
  isBody,
  readChoice,
  readDate,
  readDateAndTime,
  readText,
  readWholeNumber,
  type Body,
  type DateAndTime,
  type FieldRef,
} from "@/server/reposts/repost-body-readers";
import { invalidRepostValue } from "@/server/reposts/repost-error";
import { END_OF_DAY_WIB, wibInstant } from "@/server/reposts/repost-wib";

const MAX_CATEGORY_TITLE_LENGTH = 200;
const MAX_MONEY_AMOUNT = 9_999_999_999;
const MAX_TEAM_SIZE = 1000;

const SENTENCES = REPOST_VALUE_WORDS.id;

export type RepostFeeWaveInput = { amount: number; endsOn: string | null };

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

// A repost cabang may say that its post states no audience or no topic. The hosted reader and
// writer share RepostCategoryInput and never see these two flags.
export type RepostCabangInput = RepostCategoryInput & {
  audienceNotStated: boolean;
  topicsNotStated: boolean;
};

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

const readDescription = (source: Body, position: number): string | null => {
  const raw = source.description;
  if (raw === null || raw === undefined) return null;
  const ref = fieldRef(position, "description");
  if (typeof raw !== "string") throw invalidRepostValue(ref.key, `${ref.label} harus berupa teks.`);
  if (raw.length > MAX_REPOST_DESCRIPTION_LENGTH) {
    const limit = MAX_REPOST_DESCRIPTION_LENGTH;
    throw invalidRepostValue(ref.key, SENTENCES.limited.over_character_limit(ref.label, limit), {
      reason: "over_character_limit",
      limit,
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

const readFeeWave = (raw: unknown, position: number, wave: number): RepostFeeWaveInput => {
  const amountRef: FieldRef = {
    key: feeWaveFieldKey(position, wave, "amount"),
    label: REPOST_FEE_WAVE_FIELD_LABELS.amount,
  };
  const endsOnRef: FieldRef = {
    key: feeWaveFieldKey(position, wave, "endsOn"),
    label: REPOST_FEE_WAVE_FIELD_LABELS.endsOn,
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
  return { amount, endsOn: readDate(raw, "endsOn", endsOnRef) };
};

// The price list is checked as a whole: the last row is open-ended, so the prices cover the whole
// registration, end dates rise, and none falls after the cabang's close date.
const assertFeeWavesInOrder = (
  waves: readonly RepostFeeWaveInput[],
  position: number,
  closeDate: string | null,
): void => {
  let previousEnd: string | null = null;
  waves.forEach((wave, index) => {
    const endKey = feeWaveFieldKey(position, index, "endsOn");
    if (index === waves.length - 1 && wave.endsOn !== null) {
      throw invalidRepostValue(
        endKey,
        "Gelombang terakhir tidak boleh punya tanggal akhir. Harga terakhir berlaku sampai pendaftaran cabang ditutup.",
      );
    }
    if (wave.endsOn === null) {
      if (index !== waves.length - 1) {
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

const readFeeWaves = (
  source: Body,
  position: number,
  feeState: RepostCategoryInput["feeState"],
  closeDate: string | null,
): RepostFeeWaveInput[] => {
  if (feeState !== "stated") return [];
  const ref = fieldRef(position, "feeWaves");
  const raw = source.feeWaves ?? [];
  if (!Array.isArray(raw)) throw invalidRepostValue(ref.key, `${ref.label} harus berupa daftar.`);
  if (raw.length === 0) {
    throw invalidRepostValue(ref.key, SENTENCES.fixed.fee_missing, { reason: "fee_missing" });
  }
  if (raw.length > MAX_REPOST_FEE_WAVES) {
    const sentence = SENTENCES.limited.too_many_fee_waves(ref.label, MAX_REPOST_FEE_WAVES);
    throw invalidRepostValue(ref.key, sentence, {
      reason: "too_many_fee_waves",
      limit: MAX_REPOST_FEE_WAVES,
    });
  }
  const waves = raw.map((wave, index) => readFeeWave(wave, position, index));
  assertFeeWavesInOrder(waves, position, closeDate);
  return waves;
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

export const readCategory = (raw: unknown, position: number): RepostCategoryInput => {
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
    feeWaves: readFeeWaves(raw, position, feeState, registrationEnd?.date ?? null),
    ...readPrizes(raw, position),
    topics: readTopics(raw, position),
    description: readDescription(raw, position),
  };
};

type NotStatedKey = "audienceNotStated" | "topicsNotStated";

// A request from a form that predates the flags carries no key, which reads as false.
const readNotStated = (
  source: Body,
  key: NotStatedKey,
  ref: FieldRef,
  message: string,
): boolean => {
  const raw = source[key];
  if (raw === undefined) return false;
  if (typeof raw !== "boolean") throw invalidRepostValue(ref.key, message);
  return raw;
};

/** One repost cabang of a request: the shared fields, then the two not-stated flags. */
export const readRepostCategory = (raw: unknown, position: number): RepostCabangInput => {
  const category = readCategory(raw, position);
  const source = raw as Body;
  const audienceRef = fieldRef(position, "audience");
  const topicsRef = fieldRef(position, "topics");
  const audienceNotStated = readNotStated(
    source,
    "audienceNotStated",
    audienceRef,
    "Audiens tidak valid.",
  );
  const topicsNotStated = readNotStated(source, "topicsNotStated", topicsRef, "Topik tidak valid.");
  if (audienceNotStated && category.audience.length > 0) {
    throw invalidRepostValue(audienceRef.key, SENTENCES.fixed.audience_and_not_stated, {
      reason: "audience_and_not_stated",
    });
  }
  if (topicsNotStated && category.topics.length > 0) {
    throw invalidRepostValue(topicsRef.key, SENTENCES.fixed.topics_and_not_stated, {
      reason: "topics_and_not_stated",
    });
  }
  return { ...category, audienceNotStated, topicsNotStated };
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

/** The request keys a published repost still lacks in its cabang list. */
export const findMissingCategoryFields = (categories: readonly RepostCabangInput[]): string[] => {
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
    const topicCountIsOutside =
      category.topics.length < 1 || category.topics.length > MAX_COMPETITION_TOPICS;
    if (topicCountIsOutside && !category.topicsNotStated) {
      missing.push(categoryFieldKey(position, "topics"));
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
