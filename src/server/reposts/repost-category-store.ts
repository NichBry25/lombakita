import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-category-store");

import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import type { Database } from "@/server/db/client";
import {
  competitionCategories,
  competitionCategoryFeeWaves,
  competitionCategoryTopics,
  competitionPrizes,
  competitions,
  repostGuidebooks,
} from "@/server/db/schema";
import {
  cabangDateColumns,
  closeInstantOf,
  wibStampOrNull,
  type RepostCabangInput,
  type RepostCabangOwnFields,
  type RepostCategoryInput,
  type RepostFeeWaveInput,
  type RepostPrizeRow,
} from "@/server/reposts/repost-category-fields";
import type { DateAndTime } from "@/server/reposts/repost-body-readers";
import { repostLinkKey } from "@/server/reposts/repost-link-key";
import { isPersonLink } from "@/server/reposts/repost-person-link";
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

const ownValuesOfRow = (row: CategoryRow, prizes: RepostPrizeRow[]): RepostCabangOwnFields => ({
  registrationUrl: row.registrationUrl,
  registrationInstructions: row.registrationInstructions,
  guidebookUrl: row.guidebookUrl,
  guidebookFileId: row.guidebookFileId,
  registrationStartDate: wibStampOrNull(row.registrationStartAt),
  eventStartDate: wibStampOrNull(row.eventStartAt),
  eventEndDate: wibStampOrNull(row.eventEndAt),
  resultAnnouncementDate: wibStampOrNull(row.resultAnnouncementAt),
  location: row.location,
  locationCity: row.locationCity,
  prizes,
});

const areValuesOnCabang = async (db: CategoryDb, competitionId: string): Promise<boolean> => {
  const [repost] = await db
    .select({ cabangFieldsMovedAt: competitions.cabangFieldsMovedAt })
    .from(competitions)
    .where(eq(competitions.id, competitionId))
    .limit(1);
  return repost !== undefined && repost.cabangFieldsMovedAt !== null;
};

const loadOwnValuesByCabang = async (
  db: CategoryDb,
  rows: readonly CategoryRow[],
): Promise<Map<string, RepostCabangOwnFields>> => {
  const categoryIds = rows.map((row) => row.id);
  const prizeRows = await db
    .select()
    .from(competitionPrizes)
    .where(inArray(competitionPrizes.categoryId, categoryIds))
    .orderBy(asc(competitionPrizes.sortOrder));
  return new Map(
    rows.map((row) => {
      const prizes = prizeRows
        .filter((prize) => prize.categoryId === row.id)
        .map((prize) => ({ title: prize.title, description: prize.description ?? "" }));
      return [row.id, ownValuesOfRow(row, prizes)];
    }),
  );
};

/** The cabang of one repost in form order, in the shape a request carries them: the two not-stated flags, then each cabang's own values once they stand on the cabang. */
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
  const ownValuesByCabang = (await areValuesOnCabang(db, competitionId))
    ? await loadOwnValuesByCabang(db, rows)
    : null;

  return rows.map((row) => ({
    ...toCategoryInput(
      row,
      topicRows.filter((topic) => topic.categoryId === row.id).map((topic) => topic.topic),
      waveRows
        .filter((wave) => wave.categoryId === row.id)
        .map((wave) => ({ amount: wave.amount, endsOn: wave.endsOn, name: wave.name })),
    ),
    audienceNotStated: row.audienceNotStated,
    topicsNotStated: row.topicsNotStated,
    ...ownValuesByCabang?.get(row.id),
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

// A written cabang holds its prizes as text rows, so it keeps no rupiah amount.
const ownColumnsOf = (category: RepostCabangInput) => {
  const registrationUrl = category.registrationUrl ?? null;
  return {
    registrationUrl,
    registrationUrlKey: registrationUrl === null ? null : repostLinkKey(registrationUrl),
    registrationInstructions: category.registrationInstructions ?? null,
    guidebookUrl: category.guidebookUrl ?? null,
    guidebookFileId: category.guidebookFileId ?? null,
    ...cabangDateColumns(category),
    location: category.location ?? null,
    locationCity: category.locationCity ?? null,
    prizeTotalAmount: null,
    prizeFirstAmount: null,
  };
};

/** The row of a repost cabang: the columns a hosted cabang shares, the two not-stated flags, then its own values. */
const repostCabangRowValues = (
  competitionId: string,
  category: RepostCabangInput,
  position: number,
) => ({
  ...toCategoryValues(competitionId, category, position),
  audienceNotStated: category.audienceNotStated,
  topicsNotStated: category.topicsNotStated,
  ...ownColumnsOf(category),
});

const insertPrizeRows = async (
  tx: CategoryDb,
  competitionId: string,
  categoryId: string,
  prizes: readonly RepostPrizeRow[],
): Promise<void> => {
  if (prizes.length === 0) return;
  await tx.insert(competitionPrizes).values(
    prizes.map((prize, sortOrder) => ({
      competitionId,
      categoryId,
      sortOrder,
      title: prize.title,
      description: prize.description,
    })),
  );
};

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
        name: wave.name ?? null,
      })),
    );
  }
};

type RegistrationContactHolders = {
  textCabangIds: string[];
  linkCabangIds: string[];
  linkRepostIds: string[];
  linkGuidebookIds: string[];
  guidebookUrlCabangIds: string[];
  guidebookUrlRepostIds: string[];
  noteRepostIds: string[];
  priceNameCabangIds: string[];
  // Every repost that appears in one of the lists above, each once.
  repostIds: string[];
};

// The name a price holds once its own name is removed: "Harga" and its place in the list from 1.
const neutralPriceName = sql<string>`'Harga ' || (${competitionCategoryFeeWaves.position} + 1)`;

// A price without a name has none to compare, so it is never one of these.
const hasOwnPriceName = ne(competitionCategoryFeeWaves.name, neutralPriceName);

// Where the given reposts hold a text on how to register, a person link, notes of the Instagram
// reader or a price name other than the neutral one, any of which can hold a phone number, an email
// address, an account number or a name. A person link can stand as a registration link or as a
// guidebook link.
const findRegistrationContactHolders = async (
  db: Pick<Database, "select">,
  competitionIds: readonly string[],
): Promise<RegistrationContactHolders> => {
  const isGivenRepost = and(
    inArray(competitions.id, [...competitionIds]),
    ne(competitions.channel, "hosted"),
  );
  const cabang = await db
    .select({
      id: competitionCategories.id,
      competitionId: competitionCategories.competitionId,
      registrationUrl: competitionCategories.registrationUrl,
      registrationInstructions: competitionCategories.registrationInstructions,
      guidebookUrl: competitionCategories.guidebookUrl,
    })
    .from(competitionCategories)
    .innerJoin(competitions, eq(competitions.id, competitionCategories.competitionId))
    .where(isGivenRepost);
  const reposts = await db
    .select({
      id: competitions.id,
      registrationUrl: competitions.registrationUrl,
      guidebookUrl: competitions.guidebookUrl,
      workerReviewNotes: competitions.workerReviewNotes,
    })
    .from(competitions)
    .where(isGivenRepost);
  const guidebooks = await db
    .select({
      id: repostGuidebooks.id,
      competitionId: repostGuidebooks.competitionId,
      url: repostGuidebooks.url,
    })
    .from(repostGuidebooks)
    .innerJoin(competitions, eq(competitions.id, repostGuidebooks.competitionId))
    .where(isGivenRepost);
  const namedPrices = await db
    .select({ categoryId: competitionCategories.id, competitionId: competitions.id })
    .from(competitionCategoryFeeWaves)
    .innerJoin(
      competitionCategories,
      eq(competitionCategories.id, competitionCategoryFeeWaves.categoryId),
    )
    .innerJoin(competitions, eq(competitions.id, competitionCategories.competitionId))
    .where(and(isGivenRepost, hasOwnPriceName));

  const textCabang = cabang.filter((row) => row.registrationInstructions !== null);
  const linkCabang = cabang.filter(
    (row) => row.registrationUrl !== null && isPersonLink(row.registrationUrl),
  );
  const linkReposts = reposts.filter(
    (row) => row.registrationUrl !== null && isPersonLink(row.registrationUrl),
  );
  const linkGuidebooks = guidebooks.filter((row) => row.url !== null && isPersonLink(row.url));
  const guidebookUrlCabang = cabang.filter(
    (row) => row.guidebookUrl !== null && isPersonLink(row.guidebookUrl),
  );
  const guidebookUrlReposts = reposts.filter(
    (row) => row.guidebookUrl !== null && isPersonLink(row.guidebookUrl),
  );
  const noteReposts = reposts.filter((row) => row.workerReviewNotes !== null);
  const repostIds = [
    ...textCabang.map((row) => row.competitionId),
    ...linkCabang.map((row) => row.competitionId),
    ...linkReposts.map((row) => row.id),
    ...linkGuidebooks.map((row) => row.competitionId),
    ...guidebookUrlCabang.map((row) => row.competitionId),
    ...guidebookUrlReposts.map((row) => row.id),
    ...noteReposts.map((row) => row.id),
    ...namedPrices.map((row) => row.competitionId),
  ];
  return {
    textCabangIds: textCabang.map((row) => row.id),
    linkCabangIds: linkCabang.map((row) => row.id),
    linkRepostIds: linkReposts.map((row) => row.id),
    linkGuidebookIds: linkGuidebooks.map((row) => row.id),
    guidebookUrlCabangIds: guidebookUrlCabang.map((row) => row.id),
    guidebookUrlRepostIds: guidebookUrlReposts.map((row) => row.id),
    noteRepostIds: noteReposts.map((row) => row.id),
    priceNameCabangIds: [...new Set(namedPrices.map((row) => row.categoryId))],
    repostIds: [...new Set(repostIds)],
  };
};

/** Empties the notes of the Instagram reader on the given reposts. */
export const removeReaderNotes = async (
  tx: Pick<Database, "update">,
  competitionIds: readonly string[],
): Promise<void> => {
  await tx
    .update(competitions)
    .set({ workerReviewNotes: null })
    .where(inArray(competitions.id, [...competitionIds]));
};

/**
 * The ids among the given reposts that still hold a text on how to register, a person link, notes
 * of the Instagram reader or a price name other than the neutral one.
 */
export const listRepostsWithRegistrationContacts = async (
  db: Pick<Database, "select">,
  competitionIds: readonly string[],
): Promise<string[]> => {
  const { repostIds } = await findRegistrationContactHolders(db, competitionIds);
  return repostIds;
};

/**
 * Empties the text on how to register of every cabang of the given reposts, every registration link
 * with its key and every guidebook link that is a person link, on a cabang or on the repost row, and
 * the notes of the Instagram reader, deletes every guidebook of the list whose link is a person
 * link, and gives every named price its neutral name, its amount and day kept. Returns the ids of
 * the reposts it removed something of. The caller holds the row locks.
 */
export const removeRegistrationContacts = async (
  tx: Pick<Database, "select" | "update" | "delete">,
  competitionIds: readonly string[],
): Promise<string[]> => {
  const holders = await findRegistrationContactHolders(tx, competitionIds);
  const { textCabangIds, linkCabangIds, linkRepostIds, linkGuidebookIds } = holders;
  const { guidebookUrlCabangIds, guidebookUrlRepostIds, noteRepostIds, repostIds } = holders;
  const { priceNameCabangIds } = holders;
  const emptiedLink = { registrationUrl: null, registrationUrlKey: null };
  if (textCabangIds.length > 0) {
    await tx
      .update(competitionCategories)
      .set({ registrationInstructions: null })
      .where(inArray(competitionCategories.id, textCabangIds));
  }
  if (linkCabangIds.length > 0) {
    await tx
      .update(competitionCategories)
      .set(emptiedLink)
      .where(inArray(competitionCategories.id, linkCabangIds));
  }
  if (linkRepostIds.length > 0) {
    await tx.update(competitions).set(emptiedLink).where(inArray(competitions.id, linkRepostIds));
  }
  if (linkGuidebookIds.length > 0) {
    await tx.delete(repostGuidebooks).where(inArray(repostGuidebooks.id, linkGuidebookIds));
  }
  if (guidebookUrlCabangIds.length > 0) {
    await tx
      .update(competitionCategories)
      .set({ guidebookUrl: null })
      .where(inArray(competitionCategories.id, guidebookUrlCabangIds));
  }
  if (guidebookUrlRepostIds.length > 0) {
    await tx
      .update(competitions)
      .set({ guidebookUrl: null })
      .where(inArray(competitions.id, guidebookUrlRepostIds));
  }
  if (noteRepostIds.length > 0) await removeReaderNotes(tx, noteRepostIds);
  if (priceNameCabangIds.length > 0) {
    await tx
      .update(competitionCategoryFeeWaves)
      .set({ name: neutralPriceName })
      .where(
        and(inArray(competitionCategoryFeeWaves.categoryId, priceNameCabangIds), hasOwnPriceName),
      );
  }
  return repostIds;
};

/**
 * Replaces the whole cabang list of one repost. The caller holds the competition row lock and sits
 * in a READ COMMITTED transaction, which the deferred check of the database needs. Topics, fee
 * waves and prize rows go with the cabang they belong to.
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
    await insertPrizeRows(tx, competitionId, row.id, category.prizes ?? []);
  }
};
