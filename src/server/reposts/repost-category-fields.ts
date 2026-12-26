import { COMPETITION_AUDIENCE_VALUES, normalizeAudience } from "@/lib/competitions/audiences";
import {
  validateCompetitionTimeline,
  type CompetitionTimelineField,
} from "@/lib/competitions/competition-timeline";
import { COMPETITION_LOCATION_VALUES } from "@/lib/competitions/locations";
import { COMPETITION_MODE_VALUES } from "@/lib/competitions/modes";
import { MAX_COMPETITION_TOPICS } from "@/lib/competitions/topics";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import {
  categoryFieldKey,
  feeWaveFieldKey,
  prizeRowFieldKey,
  REPOST_CATEGORY_FIELD_LABELS,
  REPOST_FEE_WAVE_FIELD_LABELS,
} from "@/lib/reposts/repost-field-labels";
import {
  MAX_REPOST_CABANG_DESCRIPTION_LENGTH,
  MAX_REPOST_CATEGORIES,
  MAX_REPOST_DESCRIPTION_LENGTH,
  MAX_REPOST_FEE_WAVES,
  MAX_REPOST_PRIZE_ROWS,
  MAX_REPOST_PRIZE_TEXT_LENGTH,
} from "@/lib/reposts/repost-limits";
import { holdsLinkOrPhoneNumber } from "@/lib/reposts/repost-prize-text";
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
import { END_OF_DAY_WIB, START_OF_DAY_WIB, wibInstant } from "@/server/reposts/repost-wib";

const MAX_CATEGORY_TITLE_LENGTH = 200;
const MAX_CABANG_SHORT_TEXT_LENGTH = 200;
const MAX_MONEY_AMOUNT = 9_999_999_999;
const MAX_TEAM_SIZE = 1000;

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

export type RepostPrizeRow = { title: string; description: string };

/** The values a repost cabang holds for itself. Each date is YYYY-MM-DD. */
export type RepostCabangOwnFields = {
  registrationUrl: string | null;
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
// writer share RepostCategoryInput and never see these two flags, nor the cabang's own values. A
// cabang of a request carries all of its own values or none of them.
export type RepostCabangInput = RepostCategoryInput & {
  audienceNotStated: boolean;
  topicsNotStated: boolean;
} & Partial<RepostCabangOwnFields>;

export const CABANG_OWN_KEYS: readonly (keyof RepostCabangOwnFields)[] = [
  "registrationUrl",
  "guidebookUrl",
  "guidebookFileId",
  "registrationStartDate",
  "eventStartDate",
  "eventEndDate",
  "resultAnnouncementDate",
  "location",
  "locationCity",
  "prizes",
];

export const carriesOwnValues = (cabang: RepostCabangInput): boolean =>
  cabang.registrationUrl !== undefined;

type CabangDates = Pick<
  RepostCabangOwnFields,
  "registrationStartDate" | "eventStartDate" | "eventEndDate" | "resultAnnouncementDate"
>;

const instantOrNull = (date: string | null | undefined, time: string): Date | null =>
  date ? wibInstant(date, time) : null;

/** The WIB date of a stored instant, as YYYY-MM-DD. */
export const wibStampOrNull = (instant: Date | null): string | null =>
  instant === null ? null : formatWibDateStamp(instant);

export const placeHoldsCity = (location: CompetitionLocation | null): boolean =>
  location === "offline" || location === "hybrid";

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
    const message =
      error.code === "competition_topics_too_many"
        ? `${ref.label} maksimal ${MAX_COMPETITION_TOPICS}.`
        : `${ref.label} bukan pilihan yang tersedia.`;
    throw invalidRepostValue(ref.key, message);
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
  if (amount === 0) throw invalidRepostValue(ref.key, `${ref.label} harus lebih dari nol.`);
  return amount;
};

const readDescription = (source: Body, position: number, maxLength: number): string | null => {
  const raw = source.description;
  if (raw === null || raw === undefined) return null;
  const ref = fieldRef(position, "description");
  if (typeof raw !== "string") throw invalidRepostValue(ref.key, `${ref.label} harus berupa teks.`);
  if (raw.length > maxLength) {
    throw invalidRepostValue(ref.key, `${ref.label} maksimal ${maxLength} karakter.`);
  }
  return raw.trim() === "" ? null : raw;
};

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
  if (minTeamSize === 0) throw invalidRepostValue(minRef.key, `${minRef.label} minimal 1.`);
  if (maxTeamSize === 0) throw invalidRepostValue(maxRef.key, `${maxRef.label} minimal 1.`);
  if (minTeamSize !== null && maxTeamSize !== null && minTeamSize > maxTeamSize) {
    throw invalidRepostValue(
      minRef.key,
      `${minRef.label} tidak boleh melebihi ${maxRef.label.toLowerCase()}.`,
    );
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
  if (amount === null) throw invalidRepostValue(amountRef.key, `${amountRef.label} wajib diisi.`);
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
        throw invalidRepostValue(
          endKey,
          "Hanya gelombang terakhir yang boleh tanpa tanggal akhir.",
        );
      }
      return;
    }
    if (previousEnd !== null && wave.endsOn <= previousEnd) {
      throw invalidRepostValue(endKey, "Tanggal akhir gelombang harus makin lambat.");
    }
    if (closeDate !== null && wave.endsOn > closeDate) {
      throw invalidRepostValue(
        endKey,
        "Tanggal akhir gelombang tidak boleh setelah penutupan pendaftaran.",
      );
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
    throw invalidRepostValue(ref.key, "Isi minimal satu biaya.");
  }
  if (raw.length > MAX_REPOST_FEE_WAVES) {
    throw invalidRepostValue(ref.key, `${ref.label} maksimal ${MAX_REPOST_FEE_WAVES}.`);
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
    throw invalidRepostValue(
      fieldRef(position, "prizeFirstAmount").key,
      `${REPOST_CATEGORY_FIELD_LABELS.prizeFirstAmount} tidak boleh melebihi total hadiah.`,
    );
  }
  return { prizeTotalAmount, prizeFirstAmount };
};

export const readCategory = (
  raw: unknown,
  position: number,
  maxDescriptionLength: number = MAX_REPOST_DESCRIPTION_LENGTH,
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
    feeWaves: readFeeWaves(raw, position, feeState, registrationEnd?.date ?? null),
    ...readPrizes(raw, position),
    topics: readTopics(raw, position),
    description: readDescription(raw, position, maxDescriptionLength),
  };
};

const CABANG_DATE_FIELDS: Partial<Record<CompetitionTimelineField, keyof CabangDates>> = {
  eventStartAt: "eventStartDate",
  eventEndAt: "eventEndDate",
  resultAnnouncementAt: "resultAnnouncementDate",
};

// The cabang's close is left out of the order check, as the close of the repost row is. The result is
// checked as the end of its day, so results may be announced on the day the event ends.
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
  throw invalidRepostValue(categoryFieldKey(position, field), error.message);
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
  throw invalidRepostValue(ref.key, "Baris hadiah tidak boleh berisi tautan atau nomor telepon.");
};

const readPrizeRow = (raw: unknown, position: number, row: number): RepostPrizeRow => {
  const titleRef: FieldRef = { key: prizeRowFieldKey(position, row, "title"), label: "Nama" };
  const descriptionRef: FieldRef = {
    key: prizeRowFieldKey(position, row, "description"),
    label: "Hadiah",
  };
  if (!isBody(raw)) throw invalidRepostValue(titleRef.key, "Baris hadiah tidak valid.");
  if (isBlankPrizeText(raw.title)) throw invalidRepostValue(titleRef.key, "Isi nama hadiah.");
  if (isBlankPrizeText(raw.description)) {
    throw invalidRepostValue(descriptionRef.key, "Isi keterangan hadiah.");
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
    throw invalidRepostValue(ref.key, `${ref.label} maksimal ${MAX_REPOST_PRIZE_ROWS} baris.`);
  }
  return raw.map((row, index) => readPrizeRow(row, position, index));
};

const readCabangOwnValues = (source: Body, position: number): RepostCabangOwnFields => {
  const readCabangLink = (key: "registrationUrl" | "guidebookUrl") =>
    readLink(source, key, fieldRef(position, key));
  const readCabangText = (key: "guidebookFileId" | "locationCity") =>
    readText(source, key, fieldRef(position, key), MAX_CABANG_SHORT_TEXT_LENGTH);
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
    guidebookUrl: readCabangLink("guidebookUrl"),
    guidebookFileId: readCabangText("guidebookFileId"),
    ...dates,
    location,
    locationCity: placeHoldsCity(location) ? readCabangText("locationCity") : null,
    prizes: readPrizeRows(source, position),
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

/** One repost cabang of a request: the shared fields, the two not-stated flags, then its own values. */
export const readRepostCategory = (raw: unknown, position: number): RepostCabangInput => {
  const category = readCategory(raw, position, MAX_REPOST_CABANG_DESCRIPTION_LENGTH);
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
    throw invalidRepostValue(audienceRef.key, "Pilih audiens atau Tidak disebut, bukan keduanya.");
  }
  if (topicsNotStated && category.topics.length > 0) {
    throw invalidRepostValue(topicsRef.key, "Pilih topik atau Tidak disebut, bukan keduanya.");
  }
  const cabang = { ...category, audienceNotStated, topicsNotStated };
  if (!CABANG_OWN_KEYS.some((key) => key in source)) return cabang;
  return { ...cabang, ...readCabangOwnValues(source, position) };
};

/** The cabang list of a request, each one checked against itself. Whether it is complete is a later question. */
export const readCategories = (raw: unknown): RepostCabangInput[] => {
  if (!Array.isArray(raw)) {
    throw invalidRepostValue("categories", "Daftar lomba tidak valid.");
  }
  if (raw.length > MAX_REPOST_CATEGORIES) {
    throw invalidRepostValue("categories", `Maksimal ${MAX_REPOST_CATEGORIES} cabang lomba.`);
  }
  return raw.map(readRepostCategory);
};

const holdsSignUpPath = (cabang: RepostCabangInput): boolean =>
  Boolean(cabang.registrationUrl || cabang.guidebookUrl || cabang.guidebookFileId);

/**
 * The request keys a published repost still lacks in its cabang list. While the values stand on the
 * repost row, the row's own sign-up link counts for every cabang and no cabang is asked for one.
 */
export const findMissingCategoryFields = (
  categories: readonly RepostCabangInput[],
  valuesStandOnCabang: boolean,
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
    if (valuesStandOnCabang && !holdsSignUpPath(category)) {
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
