import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/hosted-cabang-store");

import { and, asc, eq, inArray, isNotNull, or, sql, type AnyColumn, type SQL } from "drizzle-orm";
import type { GroupLink } from "@/lib/competitions/group-links";
import { CompetitionError } from "@/server/competitions/competition-core";
import {
  CATEGORY_NOT_FOUND_MESSAGE,
  type HostedCategoryInput,
} from "@/server/competitions/hosted-cabang-fields";
import type { StoredFeeWave } from "@/server/competitions/paid-consent-terms";
import type { Database } from "@/server/db/client";
import {
  competitionCategories,
  competitionCategoryFeeWaves,
  competitionCategoryGroupLinks,
  competitionCategoryTopics,
  competitionRegistrations,
  financeFeeDisclosureAcknowledgements,
  teams,
  type CompetitionMode,
} from "@/server/db/schema";
import { closeInstantOf } from "@/server/reposts/repost-category-fields";
import {
  dateAndTimeOf,
  insertCategoryChildren,
  toCategoryInput,
  toCategoryValues,
} from "@/server/reposts/repost-category-store";

type HostedDb = Pick<Database, "select" | "insert" | "update" | "delete">;

export type StoredHostedCategory = HostedCategoryInput & {
  id: string;
  position: number;
  groupLinks: GroupLink[];
};

const toResultAnnouncementAt = (category: HostedCategoryInput): Date | null =>
  category.resultAnnouncement === null ? null : closeInstantOf(category.resultAnnouncement);

const toHostedCategoryValues = (
  competitionId: string,
  category: HostedCategoryInput,
  position: number,
) => ({
  ...toCategoryValues(competitionId, category, position),
  minimumParticipantEntries: category.minimumParticipantEntries,
  groupLink: category.groupLink,
  resultAnnouncementAt: toResultAnnouncementAt(category),
});

/**
 * The cabang of each listed competition in position order, in the shape a save request carries them.
 * The reads are four, whatever the number of competitions. A competition that holds no cabang has
 * no entry in the map.
 */
export const loadHostedCategoriesOfCompetitions = async (
  db: HostedDb,
  competitionIds: string[],
): Promise<Map<string, StoredHostedCategory[]>> => {
  const categoriesByCompetition = new Map<string, StoredHostedCategory[]>();
  if (competitionIds.length === 0) return categoriesByCompetition;

  const rows = await db
    .select()
    .from(competitionCategories)
    .where(inArray(competitionCategories.competitionId, competitionIds))
    .orderBy(asc(competitionCategories.position));
  if (rows.length === 0) return categoriesByCompetition;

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
  const groupLinkRows = await db
    .select()
    .from(competitionCategoryGroupLinks)
    .where(inArray(competitionCategoryGroupLinks.categoryId, categoryIds))
    .orderBy(asc(competitionCategoryGroupLinks.position));

  for (const row of rows) {
    const category: StoredHostedCategory = {
      ...toCategoryInput(
        row,
        topicRows.filter((topic) => topic.categoryId === row.id).map((topic) => topic.topic),
        waveRows
          .filter((wave) => wave.categoryId === row.id)
          .map((wave) => ({ amount: wave.amount, endsOn: wave.endsOn })),
      ),
      id: row.id,
      position: row.position,
      minimumParticipantEntries: row.minimumParticipantEntries,
      groupLink: row.groupLink,
      groupLinks: groupLinkRows
        .filter((link) => link.categoryId === row.id)
        .map((link) => ({ url: link.url, description: link.description })),
      resultAnnouncement: dateAndTimeOf(
        row.resultAnnouncementAt,
        row.resultAnnouncementAt !== null,
      ),
    };
    categoriesByCompetition.set(row.competitionId, [
      ...(categoriesByCompetition.get(row.competitionId) ?? []),
      category,
    ]);
  }
  return categoriesByCompetition;
};

/** The cabang of one hosted competition in position order, in the shape a save request carries them. */
export const loadHostedCategories = async (
  db: HostedDb,
  competitionId: string,
): Promise<StoredHostedCategory[]> => {
  const categoriesByCompetition = await loadHostedCategoriesOfCompetitions(db, [competitionId]);
  return categoriesByCompetition.get(competitionId) ?? [];
};

export type PaidHostedCategory = { id: string; firstWaveAmount: number };

/** Each cabang of the competition that holds a wave, with its position 0 wave amount, in cabang position order. */
export const listPaidHostedCategories = async (
  db: HostedDb,
  competitionId: string,
): Promise<PaidHostedCategory[]> => {
  const rows = await db
    .select({ id: competitionCategories.id, firstWaveAmount: competitionCategoryFeeWaves.amount })
    .from(competitionCategoryFeeWaves)
    .innerJoin(
      competitionCategories,
      eq(competitionCategoryFeeWaves.categoryId, competitionCategories.id),
    )
    .where(
      and(
        eq(competitionCategories.competitionId, competitionId),
        eq(competitionCategoryFeeWaves.position, 0),
      ),
    )
    .orderBy(asc(competitionCategories.position));
  return rows;
};

/** Every wave of every paid cabang of the competition, in cabang position then wave position order. */
export const listPaidHostedWaves = async (
  db: HostedDb,
  competitionId: string,
): Promise<StoredFeeWave[]> =>
  db
    .select({
      categoryId: competitionCategories.id,
      wavePosition: competitionCategoryFeeWaves.position,
      amount: competitionCategoryFeeWaves.amount,
      endsOn: competitionCategoryFeeWaves.endsOn,
    })
    .from(competitionCategoryFeeWaves)
    .innerJoin(
      competitionCategories,
      eq(competitionCategoryFeeWaves.categoryId, competitionCategories.id),
    )
    .where(eq(competitionCategories.competitionId, competitionId))
    .orderBy(asc(competitionCategories.position), asc(competitionCategoryFeeWaves.position));

/** True when any cabang of the competition holds a wave: the SQL counterpart of hasPaidCabang. */
export const hostedCompetitionHasPaidCabangSql = (competitionIdColumn: AnyColumn): SQL =>
  sql`EXISTS (
    SELECT 1
    FROM ${competitionCategories}
    INNER JOIN ${competitionCategoryFeeWaves}
      ON ${competitionCategoryFeeWaves.categoryId} = ${competitionCategories.id}
    WHERE ${competitionCategories.competitionId} = ${competitionIdColumn}
  )`;

export const insertHostedCategory = async (
  tx: HostedDb,
  competitionId: string,
  category: HostedCategoryInput,
  position: number,
): Promise<string> => {
  const [row] = await tx
    .insert(competitionCategories)
    .values(toHostedCategoryValues(competitionId, category, position))
    .returning({ id: competitionCategories.id });
  if (!row) throw new Error("Failed to insert a cabang");
  await insertCategoryChildren(tx, row.id, category);
  return row.id;
};

export const updateHostedCategoryInPlace = async (
  tx: HostedDb,
  competitionId: string,
  categoryId: string,
  category: HostedCategoryInput,
  position: number,
  rewriteWaves: boolean,
): Promise<string> => {
  const [row] = await tx
    .update(competitionCategories)
    .set({
      ...toHostedCategoryValues(competitionId, category, position),
      updatedAt: sql`now()`,
    })
    .where(
      and(
        eq(competitionCategories.id, categoryId),
        eq(competitionCategories.competitionId, competitionId),
      ),
    )
    .returning({ id: competitionCategories.id });
  if (!row) {
    throw new CompetitionError("competition_category_not_found", 404, CATEGORY_NOT_FOUND_MESSAGE, {
      fields: ["categories"],
    });
  }

  await tx
    .delete(competitionCategoryTopics)
    .where(eq(competitionCategoryTopics.categoryId, row.id));
  if (rewriteWaves) {
    await tx
      .delete(competitionCategoryFeeWaves)
      .where(eq(competitionCategoryFeeWaves.categoryId, row.id));
  }
  await insertCategoryChildren(tx, row.id, {
    ...category,
    feeWaves: rewriteWaves ? category.feeWaves : [],
  });
  return row.id;
};

/** Replaces the group links of one cabang with the given list, in list order from position 0. */
export const replaceGroupLinksOfCabang = async (
  tx: HostedDb,
  categoryId: string,
  links: readonly GroupLink[],
): Promise<void> => {
  await tx
    .delete(competitionCategoryGroupLinks)
    .where(eq(competitionCategoryGroupLinks.categoryId, categoryId));
  if (links.length === 0) return;
  await tx.insert(competitionCategoryGroupLinks).values(
    links.map((link, position) => ({
      categoryId,
      position,
      url: link.url,
      description: link.description,
    })),
  );
};

export const deleteHostedCategory = async (
  tx: HostedDb,
  competitionId: string,
  categoryId: string,
): Promise<void> => {
  await tx
    .delete(competitionCategories)
    .where(
      and(
        eq(competitionCategories.id, categoryId),
        eq(competitionCategories.competitionId, competitionId),
      ),
    );
};

export type EntryCabang = {
  categoryId: string;
  registrationEndAt: Date | null;
  mode: CompetitionMode | null;
  minTeamSize: number | null;
  maxTeamSize: number | null;
  isPaid: boolean;
  cancelledAt: Date | null;
};

/** The cabang a registration or team is checked against, read with the competition id of the route. A cabang charges when it holds a fee wave. */
export const loadEntryCabang = async (
  db: HostedDb,
  competitionId: string,
  categoryId: string,
): Promise<EntryCabang | null> => {
  const [cabang] = await db
    .select({
      registrationEndAt: competitionCategories.registrationEndAt,
      mode: competitionCategories.mode,
      minTeamSize: competitionCategories.minTeamSize,
      maxTeamSize: competitionCategories.maxTeamSize,
      isPaid: sql<boolean>`exists (select 1 from ${competitionCategoryFeeWaves} where ${competitionCategoryFeeWaves.categoryId} = ${competitionCategories}."id")`,
      cancelledAt: competitionCategories.cancelledAt,
    })
    .from(competitionCategories)
    .where(
      and(
        eq(competitionCategories.id, categoryId),
        eq(competitionCategories.competitionId, competitionId),
      ),
    )
    .limit(1);
  if (!cabang) return null;
  return { categoryId, ...cabang };
};

/** The ids of the cabang of the competition that were cancelled or confirmed. */
export const listCancelledOrConfirmedCabangIds = async (
  db: HostedDb,
  competitionId: string,
): Promise<Set<string>> => {
  const rows = await db
    .select({ id: competitionCategories.id })
    .from(competitionCategories)
    .where(
      and(
        eq(competitionCategories.competitionId, competitionId),
        or(
          isNotNull(competitionCategories.cancelledAt),
          isNotNull(competitionCategories.participationConfirmedAt),
        ),
      ),
    );
  return new Set(rows.map((row) => row.id));
};

/** True when the competition holds at least one cabang. */
export const hostedCompetitionHoldsCabang = async (
  db: HostedDb,
  competitionId: string,
): Promise<boolean> => {
  const [cabang] = await db
    .select({ id: competitionCategories.id })
    .from(competitionCategories)
    .where(eq(competitionCategories.competitionId, competitionId))
    .limit(1);
  return cabang !== undefined;
};

export type CabangChoice =
  | { kind: "cabang"; categoryId: string }
  | { kind: "no_cabang" }
  | { kind: "choice_required" }
  | { kind: "not_found" };

/** Resolves the cabang a request names, or the only one when it names none. */
export const resolveRequestedCabang = async (
  db: HostedDb,
  competitionId: string,
  requested: unknown,
): Promise<CabangChoice> => {
  if (requested === undefined) {
    const rows = await db
      .select({ id: competitionCategories.id })
      .from(competitionCategories)
      .where(eq(competitionCategories.competitionId, competitionId));
    if (rows.length > 1) return { kind: "choice_required" };
    const [onlyCabang] = rows;
    if (!onlyCabang) return { kind: "no_cabang" };
    return { kind: "cabang", categoryId: onlyCabang.id };
  }

  if (typeof requested !== "string" || requested === "") return { kind: "not_found" };

  const [row] = await db
    .select({ id: competitionCategories.id })
    .from(competitionCategories)
    .where(
      and(
        eq(competitionCategories.id, requested),
        eq(competitionCategories.competitionId, competitionId),
      ),
    )
    .limit(1);
  if (!row) return { kind: "not_found" };
  return { kind: "cabang", categoryId: row.id };
};

/** True when a registration or a team in any status, or a fee acknowledgement, points at the cabang. */
export const isHostedCategoryReferenced = async (
  tx: HostedDb,
  competitionId: string,
  categoryId: string,
): Promise<boolean> => {
  const [registration] = await tx
    .select({ id: competitionRegistrations.id })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        eq(competitionRegistrations.categoryId, categoryId),
      ),
    )
    .limit(1);
  if (registration) return true;

  const [team] = await tx
    .select({ id: teams.id })
    .from(teams)
    .where(and(eq(teams.competitionId, competitionId), eq(teams.categoryId, categoryId)))
    .limit(1);
  if (team) return true;

  const [acknowledgement] = await tx
    .select({ id: financeFeeDisclosureAcknowledgements.id })
    .from(financeFeeDisclosureAcknowledgements)
    .where(
      and(
        eq(financeFeeDisclosureAcknowledgements.competitionId, competitionId),
        eq(financeFeeDisclosureAcknowledgements.categoryId, categoryId),
      ),
    )
    .limit(1);
  return acknowledgement !== undefined;
};
