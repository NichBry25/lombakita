import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-cabang-corrections");

import { asc, eq } from "drizzle-orm";
import { categoryFieldKey } from "@/lib/reposts/repost-field-labels";
import { competitionCategories } from "@/server/db/schema";
import { isBody, type Body } from "@/server/reposts/repost-body-readers";
import {
  holdsSignUpPath,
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
import type { StoredGuidebookObject } from "@/server/reposts/repost-guidebook-store";
import type { TransactionClient } from "@/server/reposts/repost-staff-mutation";
import { writeRepostInput } from "@/server/reposts/repost-write-steps";

/** What staff change on one cabang. A key that is absent leaves that value as it is. */
export type CabangCorrection = {
  description?: unknown;
  guidebookUrl?: unknown;
  removeGuidebookFile?: true;
  prizes?: unknown;
  registrationInstructions?: unknown;
  registrationUrl?: unknown;
};

/** The corrections of one decision, by the id of the cabang. */
export type CabangCorrections = Record<string, CabangCorrection>;

// The values a correction types in, each read by the reader of the save.
const TYPED_KEYS = [
  "description",
  "guidebookUrl",
  "prizes",
  "registrationInstructions",
  "registrationUrl",
] as const;

const CORRECTION_KEYS: readonly string[] = [...TYPED_KEYS, "removeGuidebookFile"];

// The keys an older dialog sends beside categories. Refused, so its corrections are never dropped
// in silence.
const KEYS_OUTSIDE_CATEGORIES = ["description", "categoryDescriptions", "registrationUrl"];

const INVALID_CORRECTION_MESSAGE = "Koreksi tidak valid.";
const UNKNOWN_CABANG_MESSAGE =
  "Cabang tidak ditemukan di repost ini. Muat ulang halaman lalu coba lagi.";

const invalidCorrection = (message: string = INVALID_CORRECTION_MESSAGE): RepostError =>
  invalidRepostValue("categories", message);

const readCabangCorrection = (raw: unknown, withRegistrationUrl: boolean): CabangCorrection => {
  if (!isBody(raw)) throw invalidCorrection();
  const keys = Object.keys(raw);
  if (!keys.every((key) => CORRECTION_KEYS.includes(key))) throw invalidCorrection();
  if (keys.includes("registrationUrl") && !withRegistrationUrl) throw invalidCorrection();
  if (keys.includes("removeGuidebookFile") && raw.removeGuidebookFile !== true) {
    throw invalidCorrection();
  }
  return raw as CabangCorrection;
};

/** Checks the shape of the categories of a decision. The values are read when they are stored. */
export const parseCabangCorrections = (
  body: Body,
  options: { withRegistrationUrl: boolean },
): CabangCorrections => {
  if (KEYS_OUTSIDE_CATEGORIES.some((key) => key in body)) {
    throw invalidCorrection(OUTDATED_PAGE_MESSAGE);
  }
  const { categories } = body;
  if (categories === undefined) return {};
  if (!isBody(categories)) throw invalidCorrection();
  return Object.fromEntries(
    Object.entries(categories).map(([categoryId, raw]) => [
      categoryId,
      readCabangCorrection(raw, options.withRegistrationUrl),
    ]),
  );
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

// Only the corrected values pass the reader of the save, so a value staff did not correct is never
// read again and cannot refuse a removal.
const correctedCabang = (
  current: RepostCabangInput,
  correction: CabangCorrection,
  position: number,
): RepostCabangInput => {
  const typedKeys = TYPED_KEYS.filter((key) => key in correction);
  const typed = Object.fromEntries(typedKeys.map((key) => [key, correction[key]]));
  const read = readRepostCategory(typed, position);
  const changed = Object.fromEntries(typedKeys.map((key) => [key, read[key]]));
  const fileRemoval = correction.removeGuidebookFile ? { guidebookFileId: null } : {};
  return { ...current, ...changed, ...fileRemoval };
};

// A cabang that had no sign-up link and no text before the correction is left as it is. Both lists
// name the same cabang at the same position.
const assertEveryCabangKeepsASource = (
  before: readonly RepostCabangInput[],
  after: readonly RepostCabangInput[],
): void => {
  const position = after.findIndex((cabang, index) => {
    const held = holdsSignUpPath(before[index] ?? {});
    return held && !holdsSignUpPath(cabang);
  });
  if (position === -1) return;
  const title = after[position]?.title.trim() ?? "";
  const name = title === "" ? `Cabang ${position + 1}` : `Cabang "${title}"`;
  throw new RepostError(
    "repost_cabang_link_required",
    409,
    `${name} tidak punya tautan pendaftaran atau cara mendaftar lagi. Isi cara mendaftar, atau turunkan repost ini.`,
    { fields: [categoryFieldKey(position, "registrationInstructions")] },
  );
};

/**
 * Writes the corrections of a staff decision over what each cabang of the repost holds. The values
 * stand on the cabang afterwards, also with no corrections. The caller holds the row lock, passes
 * the current repost row and deletes the returned objects once it has committed.
 */
export const storeCabangCorrections = async (
  tx: TransactionClient,
  repost: RepostRow,
  corrections: CabangCorrections,
): Promise<{ cabangFields: string[]; removedGuidebookFiles: StoredGuidebookObject[] }> => {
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
  if (repost.takenDownAt === null) assertEveryCabangKeepsASource(current, merged);

  // One write for every cabang, because a save gives each cabang a new id.
  const saved = await writeRepostInput(
    tx,
    repost,
    { categories: merged },
    { signUpPathRule: "do_not_ask" },
  );
  const cabangFields = (saved.auditMetadata.cabangFields as string[] | undefined) ?? [];
  return { cabangFields, removedGuidebookFiles: saved.removedGuidebookFiles };
};
