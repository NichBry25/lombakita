import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-category-store");

import { asc, eq, inArray } from "drizzle-orm";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import type { Database } from "@/server/db/client";
import {
  competitionCategories,
  competitionCategoryFeeWaves,
  competitionCategoryTopics,
} from "@/server/db/schema";
import {
  closeInstantOf,
  type RepostCabangInput,
  type RepostCategoryInput,
  type RepostFeeWaveInput,
} from "@/server/reposts/repost-category-fields";
import type { DateAndTime } from "@/server/reposts/repost-body-readers";
import { wibClockTimeOf } from "@/server/reposts/repost-wib";

type CategoryDb = Pick<Database, "select" | "insert" | "delete">;

type CategoryRow = typeof competitionCategories.$inferSelect;

export const dateAndTimeOf = (at: Date | null, hasTime: boolean | null): DateAndTime | null => {
  if (at === null) return null;
  const time = hasTime === true ? wibClockTimeOf(at) : null;
  return { date: formatWibDateStamp(at), time };
};

export const toCategoryInput = (
  row: CategoryRow,
  topics: RepostCategoryInput["topics"],
  feeWaves: RepostFeeWaveInput[],
): RepostCategoryInput => ({
  title: row.title,
  registrationEnd: dateAndTimeOf(row.registrationEndAt, row.registrationEndHasTime),
  submissionDeadline: dateAndTimeOf(row.submissionDeadlineAt, row.submissionDeadlineHasTime),
  audience: row.audience ?? [],
  mode: row.mode,
  minTeamSize: row.minTeamSize,
  maxTeamSize: row.maxTeamSize,
  feeState: row.feeState,
  feeBasis: row.feeBasis,
  feeWaves,
  prizeTotalAmount: row.prizeTotalAmount,
  prizeFirstAmount: row.prizeFirstAmount,
  topics,
  description: row.description,
});

/** The cabang of one repost in form order, in the shape a request carries them, the two not-stated flags last as the request reader puts them. */
export const loadRepostCategories = async (
  db: CategoryDb,
  competitionId: string,
): Promise<RepostCabangInput[]> => {
  const rows = await db
    .select()
    .from(competitionCategories)
    .where(eq(competitionCategories.competitionId, competitionId))
    .orderBy(asc(competitionCategories.position));
  if (rows.length === 0) return [];

  const categoryIds = rows.map((row) => row.id);
  const topicRows = await db
    .select()
    .from(competitionCategoryTopics)
    .where(inArray(competitionCategoryTopics.categoryId, categoryIds))
    .orderBy(asc(competitionCategoryTopics.position));
  const waveRows = await db
    .select()
    .from(competitionCategoryFeeWaves)
    .where(inArray(competitionCategoryFeeWaves.categoryId, categoryIds))
    .orderBy(asc(competitionCategoryFeeWaves.position));

  return rows.map((row) => ({
    ...toCategoryInput(
      row,
      topicRows.filter((topic) => topic.categoryId === row.id).map((topic) => topic.topic),
      waveRows
        .filter((wave) => wave.categoryId === row.id)
        .map((wave) => ({ amount: wave.amount, endsOn: wave.endsOn })),
    ),
    audienceNotStated: row.audienceNotStated,
    topicsNotStated: row.topicsNotStated,
  }));
};

export const toCategoryValues = (
  competitionId: string,
  category: RepostCategoryInput,
  position: number,
) => {
  const close = category.registrationEnd;
  const deadline = category.submissionDeadline;
  return {
    competitionId,
    position,
    title: category.title,
    registrationEndAt: close === null ? null : closeInstantOf(close),
    registrationEndHasTime: close === null ? null : close.time !== null,
    submissionDeadlineAt: deadline === null ? null : closeInstantOf(deadline),
    submissionDeadlineHasTime: deadline === null ? null : deadline.time !== null,
    audience: category.audience.length === 0 ? null : category.audience,
    mode: category.mode,
    minTeamSize: category.minTeamSize,
    maxTeamSize: category.maxTeamSize,
    feeState: category.feeState,
    feeBasis: category.feeBasis,
    prizeTotalAmount: category.prizeTotalAmount,
    prizeFirstAmount: category.prizeFirstAmount,
    description: category.description,
  };
};

/** The row of a repost cabang: the columns a hosted cabang shares, then the two not-stated flags. */
const repostCabangRowValues = (
  competitionId: string,
  category: RepostCabangInput,
  position: number,
) => ({
  ...toCategoryValues(competitionId, category, position),
  audienceNotStated: category.audienceNotStated,
  topicsNotStated: category.topicsNotStated,
});

export const insertCategoryChildren = async (
  tx: CategoryDb,
  categoryId: string,
  category: RepostCategoryInput,
): Promise<void> => {
  if (category.topics.length > 0) {
    await tx
      .insert(competitionCategoryTopics)
      .values(category.topics.map((topic, position) => ({ categoryId, topic, position })));
  }
  if (category.feeWaves.length > 0) {
    await tx.insert(competitionCategoryFeeWaves).values(
      category.feeWaves.map((wave, position) => ({
        categoryId,
        position,
        amount: wave.amount,
        endsOn: wave.endsOn,
      })),
    );
  }
};

/**
 * Replaces the whole cabang list of one repost. The caller holds the competition row lock and sits
 * in a READ COMMITTED transaction, which the deferred check of the database needs. Topics and fee
 * waves go with the cabang they belong to.
 */
export const replaceRepostCategories = async (
  tx: CategoryDb,
  competitionId: string,
  categories: readonly RepostCabangInput[],
): Promise<void> => {
  await tx
    .delete(competitionCategories)
    .where(eq(competitionCategories.competitionId, competitionId));
  for (const [position, category] of categories.entries()) {
    const [row] = await tx
      .insert(competitionCategories)
      .values(repostCabangRowValues(competitionId, category, position))
      .returning({ id: competitionCategories.id });
    if (!row) throw new Error("Failed to insert a cabang");
    await insertCategoryChildren(tx, row.id, category);
  }
};
