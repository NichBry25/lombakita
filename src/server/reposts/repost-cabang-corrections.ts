import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-cabang-corrections");

import { asc, eq } from "drizzle-orm";
import { REPOST_VALUE_WORDS } from "@/lib/language/words/repost-value-words";
import {
  categoryFieldKey,
  feeWaveFieldKey,
  REPOST_GUIDEBOOK_FIELD_LABELS,
  UNNAMED_GUIDEBOOK,
} from "@/lib/reposts/repost-field-labels";
import { competitionCategories } from "@/server/db/schema";
import { isBody, type Body } from "@/server/reposts/repost-body-readers";
import {
  holdsSignUpPath,
  isBlankFeeWaveName,
  readRepostCategory,
  type RepostCabangInput,
} from "@/server/reposts/repost-category-fields";
import { loadRepostCategories } from "@/server/reposts/repost-category-store";
import { viewRepostCabang } from "@/server/reposts/repost-cabang-view";
import {
  invalidRepostValue,
  OUTDATED_PAGE_MESSAGE,
  RepostError,
} from "@/server/reposts/repost-error";
import type { RepostRow } from "@/server/reposts/repost-fields";
import {
  assertGuidebookNameHoldsNoLink,
  guidebookIdentityOf,
  loadRepostGuidebooks,
  readVisibleGuidebookName,
  type RepostGuidebookInput,
} from "@/server/reposts/repost-guidebook-list";
import type { StoredGuidebookObject } from "@/server/reposts/repost-guidebook-store";
import {
  loadRepostStages,
  readStageTitle,
  type RepostStageInput,
} from "@/server/reposts/repost-stages";
import type { TransactionClient } from "@/server/reposts/repost-staff-mutation";
import { writeRepostInput } from "@/server/reposts/repost-write-steps";

/** What staff change on one cabang. A key that is absent leaves that value as it is. */
export type CabangCorrection = {
  description?: unknown;
  prizes?: unknown;
  registrationInstructions?: unknown;
  registrationUrl?: unknown;
  locationCity?: unknown;
  // The names of the prices, in the order of the price rows.
  feeWaveNames?: unknown;
};

/** The corrections of one decision, by the id of the cabang. */
export type CabangCorrections = Record<string, CabangCorrection>;

/** What staff change on one entry of the guidebook list, named by its link or its file. */
export type GuidebookCorrection = {
  url: string | null;
  fileId: string | null;
  change: { remove: true } | { remove: false; name: string };
};

// The title and the days of a stage as staff saw them. A stage of one day has no last day.
type SeenStage = {
  storedTitle: string;
  storedStartDate: string;
  storedEndDate: string | null;
};

/** What staff change on one stage, named by its place in the stored list and what was seen there. */
export type StageCorrection = SeenStage & {
  position: number;
  change: { remove: true } | { remove: false; title: unknown };
};

// The values a correction types in, each read by the reader of the save.
const TYPED_KEYS = [
  "description",
  "prizes",
  "registrationInstructions",
  "registrationUrl",
  "locationCity",
] as const;

const CORRECTION_KEYS: readonly string[] = [...TYPED_KEYS, "feeWaveNames"];

const STAGE_CHANGE_KEYS = ["title", "remove"];

// The keys an older dialog sends beside categories and inside one. Refused, so its corrections are
// never dropped in silence.
const KEYS_OUTSIDE_CATEGORIES = ["description", "categoryDescriptions", "registrationUrl"];
const OUTDATED_CABANG_KEYS = ["guidebookUrl", "removeGuidebookFile"];

const GUIDEBOOK_TARGET_KEYS = ["url", "fileId"];
const GUIDEBOOK_CHANGE_KEYS = ["remove", "name"];

const INVALID_CORRECTION_MESSAGE = "Koreksi tidak valid.";
const UNKNOWN_CABANG_MESSAGE =
  "Cabang tidak ditemukan di repost ini. Muat ulang halaman lalu coba lagi.";

const invalidCorrection = (message: string = INVALID_CORRECTION_MESSAGE): RepostError =>
  invalidRepostValue("categories", message);

const readCabangCorrection = (raw: unknown): CabangCorrection => {
  if (!isBody(raw)) throw invalidCorrection();
  const keys = Object.keys(raw);
  if (keys.some((key) => OUTDATED_CABANG_KEYS.includes(key))) {
    throw invalidCorrection(OUTDATED_PAGE_MESSAGE);
  }
  if (!keys.every((key) => CORRECTION_KEYS.includes(key))) throw invalidCorrection();
  return raw as CabangCorrection;
};

/** Checks the shape of the categories of a decision. The values are read when they are stored. */
export const parseCabangCorrections = (body: Body): CabangCorrections => {
  if (KEYS_OUTSIDE_CATEGORIES.some((key) => key in body)) {
    throw invalidCorrection(OUTDATED_PAGE_MESSAGE);
  }
  const { categories } = body;
  if (categories === undefined) return {};
  if (!isBody(categories)) throw invalidCorrection();
  return Object.fromEntries(
    Object.entries(categories).map(([categoryId, raw]) => [categoryId, readCabangCorrection(raw)]),
  );
};

/** Refuses the stage list in a decision that takes none, so it is never dropped in silence. */
export const assertNoStageCorrections = (body: Body): void => {
  if ("stages" in body) throw invalidCorrection(OUTDATED_PAGE_MESSAGE);
};

const invalidGuidebookCorrection = (): RepostError =>
  invalidRepostValue("guidebooks", INVALID_CORRECTION_MESSAGE);

const readGuidebookName = (raw: Body): string => {
  const ref = { key: "guidebooks", label: REPOST_GUIDEBOOK_FIELD_LABELS.name };
  const name = readVisibleGuidebookName(raw, ref);
  if (name !== null) assertGuidebookNameHoldsNoLink(name, ref.key);
  return name ?? UNNAMED_GUIDEBOOK;
};

const holdsOneOf = (keys: readonly string[], choices: readonly string[]): boolean =>
  keys.filter((key) => choices.includes(key)).length === 1;

const readGuidebookCorrection = (raw: unknown): GuidebookCorrection => {
  if (!isBody(raw)) throw invalidGuidebookCorrection();
  const keys = Object.keys(raw);
  const hasShape =
    keys.length === 2 &&
    holdsOneOf(keys, GUIDEBOOK_TARGET_KEYS) &&
    holdsOneOf(keys, GUIDEBOOK_CHANGE_KEYS);
  if (!hasShape) throw invalidGuidebookCorrection();
  const target = "url" in raw ? raw.url : raw.fileId;
  if (typeof target !== "string" || target === "") throw invalidGuidebookCorrection();
  if ("remove" in raw && raw.remove !== true) throw invalidGuidebookCorrection();

  const url = "url" in raw ? target : null;
  const fileId = "fileId" in raw ? target : null;
  if ("remove" in raw) return { url, fileId, change: { remove: true } };
  return { url, fileId, change: { remove: false, name: readGuidebookName(raw) } };
};

/** The guidebook corrections of a decision, none when it sends no list. */
export const parseGuidebookCorrections = (body: Body): GuidebookCorrection[] => {
  const { guidebooks } = body;
  if (guidebooks === undefined) return [];
  if (!Array.isArray(guidebooks)) throw invalidGuidebookCorrection();
  return guidebooks.map(readGuidebookCorrection);
};

const invalidStageCorrection = (): RepostError =>
  invalidRepostValue("stages", INVALID_CORRECTION_MESSAGE);

const readSeenStage = (raw: Body): SeenStage => {
  const { storedTitle, storedStartDate, storedEndDate } = raw;
  if (typeof storedTitle !== "string") throw invalidStageCorrection();
  if (typeof storedStartDate !== "string") throw invalidStageCorrection();
  if (storedEndDate !== null && typeof storedEndDate !== "string") throw invalidStageCorrection();
  return { storedTitle, storedStartDate, storedEndDate };
};

const readStageCorrection = (raw: unknown): StageCorrection => {
  if (!isBody(raw)) throw invalidStageCorrection();
  const keys = Object.keys(raw);
  const hasShape = keys.length === 5 && holdsOneOf(keys, STAGE_CHANGE_KEYS);
  if (!hasShape) throw invalidStageCorrection();
  const { position } = raw;
  if (typeof position !== "number" || !Number.isInteger(position)) throw invalidStageCorrection();
  const seen = readSeenStage(raw);
  if (!("remove" in raw)) {
    return { position, ...seen, change: { remove: false, title: raw.title } };
  }
  if (raw.remove !== true) throw invalidStageCorrection();
  return { position, ...seen, change: { remove: true } };
};

/** The stage corrections of a decision, none when it sends no list. */
export const parseStageCorrections = (body: Body): StageCorrection[] => {
  const { stages } = body;
  if (stages === undefined) return [];
  if (!Array.isArray(stages)) throw invalidStageCorrection();
  return stages.map(readStageCorrection);
};

const outdatedStageCorrection = (): RepostError =>
  invalidRepostValue("stages", OUTDATED_PAGE_MESSAGE);

const isSeenStage = (stored: RepostStageInput, seen: SeenStage): boolean =>
  stored.title === seen.storedTitle &&
  stored.startDate === seen.storedStartDate &&
  stored.endDate === seen.storedEndDate;

// A save can move another stage to a position after staff read the list, so each correction must
// still find there the title and the days staff saw.
const stageChangesByPosition = (
  stored: readonly RepostStageInput[],
  corrections: readonly StageCorrection[],
): Map<number, StageCorrection["change"]> => {
  const changeByPosition = new Map<number, StageCorrection["change"]>();
  for (const correction of corrections) {
    const { position, change } = correction;
    const storedStage = stored[position];
    if (storedStage === undefined || changeByPosition.has(position)) {
      throw outdatedStageCorrection();
    }
    if (!isSeenStage(storedStage, correction)) throw outdatedStageCorrection();
    changeByPosition.set(position, change);
  }
  return changeByPosition;
};

// A stage no correction names stays as it is. A corrected title passes the reader of the save.
const correctedStages = (
  stored: readonly RepostStageInput[],
  corrections: readonly StageCorrection[],
): RepostStageInput[] => {
  const changeByPosition = stageChangesByPosition(stored, corrections);
  return stored.flatMap((stage, position) => {
    const change = changeByPosition.get(position);
    if (change === undefined) return [stage];
    if (change.remove) return [];
    return [{ ...stage, title: readStageTitle({ title: change.title }, position) }];
  });
};

const unknownGuidebookError = (): RepostError =>
  invalidRepostValue("guidebooks", REPOST_VALUE_WORDS.id.fixed.guidebook_entry_not_found, {
    reason: "guidebook_entry_not_found",
  });

// An entry no correction names stays as it is.
const correctedGuidebooks = (
  stored: readonly RepostGuidebookInput[],
  corrections: readonly GuidebookCorrection[],
): RepostGuidebookInput[] => {
  const storedIdentities = new Set(stored.map(guidebookIdentityOf));
  const changeByIdentity = new Map(
    corrections.map((correction) => {
      const identity = guidebookIdentityOf(correction);
      if (!storedIdentities.has(identity)) throw unknownGuidebookError();
      return [identity, correction.change];
    }),
  );
  return stored.flatMap((entry) => {
    const change = changeByIdentity.get(guidebookIdentityOf(entry));
    if (change === undefined) return [entry];
    return change.remove ? [] : [{ ...entry, name: change.name }];
  });
};

const listCategoryIds = async (tx: TransactionClient, competitionId: string): Promise<string[]> => {
  const rows = await tx
    .select({ id: competitionCategories.id })
    .from(competitionCategories)
    .where(eq(competitionCategories.competitionId, competitionId))
    .orderBy(asc(competitionCategories.position));
  return rows.map((row) => row.id);
};

/** The cabang of one repost with every value each one holds, and their ids, both in position order. */
export const loadViewedRepostCabang = async (
  tx: TransactionClient,
  repost: RepostRow,
): Promise<{ categoryIds: string[]; cabang: RepostCabangInput[] }> => {
  const categoryIds = await listCategoryIds(tx, repost.id);
  const stored = await loadRepostCategories(tx, repost.id);
  return { categoryIds, cabang: viewRepostCabang(repost, stored) };
};

// A name is read inside its price list, because it decides which order rule its price follows.
const priceListWithNames = (current: RepostCabangInput, names: unknown) => {
  const { feeState, registrationEnd, feeWaves } = current;
  if (!Array.isArray(names) || names.length !== feeWaves.length) throw invalidCorrection();
  const renamedWaves = feeWaves.map((wave, index) => ({ ...wave, name: names[index] }));
  return { feeState, registrationEnd, feeWaves: renamedWaves };
};

const isReadableCabang = (cabang: Body, position: number): boolean => {
  try {
    readRepostCategory(cabang, position);
    return true;
  } catch (error) {
    if (!(error instanceof RepostError)) throw error;
    return false;
  }
};

// The database holds no text with a NUL, so no price can hold this name.
const nameNoPriceHolds = (index: number): string => `\u0000${index}`;

// The price whose emptied name makes the list unreadable, or null when the list is unreadable for
// another reason: naming every emptied price would not make it readable either.
const findPriceThatNeedsItsName = (
  current: RepostCabangInput,
  sent: Body,
  names: readonly unknown[],
  position: number,
): number | null => {
  const emptied = current.feeWaves.flatMap((wave, index) =>
    wave.name && isBlankFeeWaveName(names[index]) ? [index] : [],
  );
  const readsWhenNaming = (named: readonly number[]): boolean => {
    const filledNames = names.map((name, index) =>
      named.includes(index) ? nameNoPriceHolds(index) : name,
    );
    return isReadableCabang({ ...sent, ...priceListWithNames(current, filledNames) }, position);
  };
  if (emptied.length === 0 || !readsWhenNaming(emptied)) return null;
  return emptied.find((index) => readsWhenNaming([index])) ?? emptied[0] ?? null;
};

const priceNeedsNameError = (position: number, wave: number): RepostError =>
  invalidRepostValue(
    feeWaveFieldKey(position, wave, "name"),
    REPOST_VALUE_WORDS.id.fixed.fee_wave_needs_name,
    { reason: "fee_wave_needs_name" },
  );

const readWithRenamedPrices = (
  current: RepostCabangInput,
  sent: Body,
  names: unknown,
  position: number,
): RepostCabangInput => {
  const priceList = priceListWithNames(current, names);
  try {
    return readRepostCategory({ ...sent, ...priceList }, position);
  } catch (error) {
    const wave = findPriceThatNeedsItsName(current, sent, names as unknown[], position);
    if (wave === null) throw error;
    throw priceNeedsNameError(position, wave);
  }
};

// Only the corrected values pass the reader of the save, so a value staff did not correct is never
// read again and cannot refuse a removal. The place is read beside the format the cabang holds,
// which decides whether it may have one.
const correctedCabang = (
  current: RepostCabangInput,
  correction: CabangCorrection,
  position: number,
): RepostCabangInput => {
  const typedKeys = TYPED_KEYS.filter((key) => key in correction);
  const typed = Object.fromEntries(typedKeys.map((key) => [key, correction[key]]));
  const format = "locationCity" in correction ? { location: current.location } : {};
  const renamesPrices = "feeWaveNames" in correction;
  const sent = { ...typed, ...format };
  const read = renamesPrices
    ? readWithRenamedPrices(current, sent, correction.feeWaveNames, position)
    : readRepostCategory(sent, position);
  const changed = Object.fromEntries(typedKeys.map((key) => [key, read[key]]));
  const renamed = renamesPrices ? { feeWaves: read.feeWaves } : {};
  return { ...current, ...changed, ...renamed };
};

// A cabang that had no sign-up link and no text before the correction is left as it is, unless the
// correction takes out the last guidebook: the database then has nothing to accept it by. Both lists
// name the same cabang at the same position.
const assertEveryCabangKeepsASource = (
  before: readonly RepostCabangInput[],
  after: readonly RepostCabangInput[],
  { takesOutLastGuidebook }: { takesOutLastGuidebook: boolean },
): void => {
  const position = after.findIndex((cabang, index) => {
    if (holdsSignUpPath(cabang)) return false;
    return takesOutLastGuidebook || holdsSignUpPath(before[index] ?? {});
  });
  if (position === -1) return;
  const title = after[position]?.title.trim() ?? "";
  const name = title === "" ? `Cabang ${position + 1}` : `Cabang "${title}"`;
  throw new RepostError(
    "repost_cabang_link_required",
    409,
    `${name} tidak punya tautan pendaftaran atau cara/ketentuan mendaftar lagi. Isi cara/ketentuan mendaftar, atau turunkan repost ini.`,
    { fields: [categoryFieldKey(position, "registrationInstructions")] },
  );
};

// The corrected stage list as the save takes it. A decision that names no stage sends none, so the
// stored list is not rewritten.
const stageInputOf = async (
  tx: TransactionClient,
  competitionId: string,
  corrections: readonly StageCorrection[],
): Promise<{ stages?: RepostStageInput[] }> => {
  if (corrections.length === 0) return {};
  const stored = await loadRepostStages(tx, competitionId);
  return { stages: correctedStages(stored, corrections) };
};

/**
 * Writes the corrections of a staff decision over what each cabang of the repost, its guidebook list
 * and its stages hold. The values stand on the cabang and the guidebooks in the list afterwards,
 * also with no corrections. The caller holds the row lock, passes the current repost row and deletes
 * the returned objects once it has committed.
 */
export const storeCabangCorrections = async (
  tx: TransactionClient,
  repost: RepostRow,
  corrections: CabangCorrections,
  guidebookCorrections: readonly GuidebookCorrection[],
  stageCorrections: readonly StageCorrection[] = [],
): Promise<{
  cabangFields: string[];
  isGuidebookListChanged: boolean;
  isStageListChanged: boolean;
  removedGuidebookFiles: StoredGuidebookObject[];
}> => {
  const { categoryIds, cabang: current } = await loadViewedRepostCabang(tx, repost);
  const correctionByPosition = new Map(
    Object.entries(corrections).map(([categoryId, correction]) => {
      const position = categoryIds.indexOf(categoryId);
      if (position === -1) throw invalidCorrection(UNKNOWN_CABANG_MESSAGE);
      return [position, correction];
    }),
  );
  const merged = current.map((cabang, position) => {
    const correction = correctionByPosition.get(position);
    return correction ? correctedCabang(cabang, correction, position) : cabang;
  });
  const storedGuidebooks = await loadRepostGuidebooks(tx, repost.id);
  const guidebooks = correctedGuidebooks(storedGuidebooks, guidebookCorrections);
  if (repost.takenDownAt === null) {
    const takesOutLastGuidebook = storedGuidebooks.length > 0 && guidebooks.length === 0;
    assertEveryCabangKeepsASource(current, merged, { takesOutLastGuidebook });
  }

  const stageInput = await stageInputOf(tx, repost.id, stageCorrections);
  // One write for every cabang, because a save gives each cabang a new id.
  const saved = await writeRepostInput(
    tx,
    repost,
    { categories: merged, guidebooks, ...stageInput },
    { signUpPathRule: "do_not_ask", isStaffWrite: true },
  );
  const cabangFields = (saved.auditMetadata.cabangFields as string[] | undefined) ?? [];
  const writtenFields = saved.auditMetadata.fields as string[];
  const isGuidebookListChanged = writtenFields.includes("guidebooks");
  return {
    cabangFields,
    isGuidebookListChanged,
    isStageListChanged: writtenFields.includes("stages"),
    removedGuidebookFiles: saved.removedGuidebookFiles,
  };
};
