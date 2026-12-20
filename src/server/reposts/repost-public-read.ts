import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-public-read");

import { and, asc, eq, getTableColumns, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { prizeListTotals } from "@/lib/competitions/prize-list-totals";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionAddressRedirects,
  competitionCategories,
  competitionCategoryFeeWaves,
  competitionCategoryTopics,
  competitionImages,
  competitionPrizes,
  competitions,
  institutions,
  competitionContacts,
  type CompetitionAudience,
  type CompetitionLocation,
  type CompetitionMode,
  type CompetitionTopic,
} from "@/server/db/schema";
import {
  listCompetitionImages,
  type CompetitionImageView,
} from "@/server/competitions/competition-image-service";
import {
  repostOrganizerLineSql,
  repostTodayPriceSql,
  repostTodayWavePositionSql,
} from "@/server/reposts/repost-public-sql";

type FeeState = (typeof competitionCategories.$inferSelect)["feeState"];
type FeeBasis = (typeof competitionCategories.$inferSelect)["feeBasis"];
type SourcePlatform = (typeof competitions.$inferSelect)["sourcePlatform"];

export type RepostFeeWaveView = {
  amount: number;
  // The last WIB calendar day of this price as YYYY-MM-DD, null for the open-ended wave.
  endsOn: string | null;
  isCurrent: boolean;
};

export type PublicPrizeView = {
  rankLabel: string | null;
  title: string;
  description: string | null;
  cashAmount: string | null;
  isCertificate: boolean;
};

export type RepostCategoryView = {
  id: string;
  title: string;
  registrationEndAt: Date | null;
  registrationEndHasTime: boolean | null;
  submissionDeadlineAt: Date | null;
  submissionDeadlineHasTime: boolean | null;
  audience: CompetitionAudience[] | null;
  mode: CompetitionMode | null;
  minTeamSize: number | null;
  maxTeamSize: number | null;
  feeState: FeeState;
  feeBasis: FeeBasis;
  feeWaves: RepostFeeWaveView[];
  // Whole rupiah. 0 for a free cabang, null when nothing is stated for today.
  todayPrice: number | null;
  prizeTotalAmount: number | null;
  prizeFirstAmount: number | null;
  topics: CompetitionTopic[];
  description: string | null;
  minimumParticipantEntries: number | null;
  resultAnnouncementAt: Date | null;
  cancelledAt: Date | null;
  cancellationReason: string | null;
  prizes: PublicPrizeView[];
};

export type RepostContactView = {
  id: string;
  name: string;
  phone: string | null;
  roleLabel: string | null;
};

export type PublicRepostDetail = {
  organizerLine: string;
  organizerWebsiteUrl: string | null;
  sourcePlatform: SourcePlatform;
  sourcePlatformOther: string | null;
  sourceAccount: string | null;
  // The day the source was read, as YYYY-MM-DD.
  sourceTakenOn: string | null;
  originalPostUrl: string | null;
  registrationUrl: string | null;
  guidebookUrl: string | null;
  location: CompetitionLocation | null;
  locationCity: string | null;
  // Set once an organiser claimed the repost and it moved into their workspace.
  claimedAt: Date | null;
  // The awarding ceremony, at the start of its WIB day. The teaser never carries it.
  awardingAt: Date | null;
  images: CompetitionImageView[];
  contacts: RepostContactView[];
  categories: RepostCategoryView[];
};

export type RepostTeaserCategoryView = Pick<
  RepostCategoryView,
  | "id"
  | "title"
  | "registrationEndAt"
  | "registrationEndHasTime"
  | "audience"
  | "mode"
  | "feeState"
  | "feeBasis"
  | "todayPrice"
  | "prizeTotalAmount"
  | "topics"
>;

export type RepostTakedownContactView = Pick<RepostContactView, "id" | "name" | "roleLabel">;

/**
 * What the page of a published repost shows a visitor who is not signed in. It holds no link that
 * leaves for the organiser, no phone number, no description and no poster address, so a page built
 * from it cannot show one.
 */
export type PublicRepostTeaser = {
  organizerLine: string;
  locationCity: string | null;
  claimedAt: Date | null;
  hasRegistrationLink: boolean;
  firstPosterId: string | null;
  takedownContacts: RepostTakedownContactView[];
  categories: RepostTeaserCategoryView[];
};

const selectRepostColumns = (db: Database, competitionId: string) =>
  db
    .select({
      organizerLine: sql<string>`${repostOrganizerLineSql}`,
      organizerWebsiteUrl: competitions.organizerWebsiteUrl,
      sourcePlatform: competitions.sourcePlatform,
      sourcePlatformOther: competitions.sourcePlatformOther,
      sourceAccount: competitions.sourceAccount,
      sourceTakenOn: competitions.sourceTakenOn,
      originalPostUrl: competitions.originalPostUrl,
      registrationUrl: competitions.registrationUrl,
      guidebookUrl: competitions.guidebookUrl,
      location: competitions.location,
      locationCity: competitions.locationCity,
      claimedAt: competitions.claimedAt,
      awardingAt: competitions.awardingAt,
    })
    .from(competitions)
    .where(eq(competitions.id, competitionId));

const selectContacts = (db: Database, competitionId: string): Promise<RepostContactView[]> =>
  db
    .select({
      id: competitionContacts.id,
      name: competitionContacts.name,
      phone: competitionContacts.phone,
      roleLabel: competitionContacts.roleLabel,
    })
    .from(competitionContacts)
    .where(eq(competitionContacts.competitionId, competitionId))
    .orderBy(asc(competitionContacts.sortOrder));

// The price columns are nested in another template: a select that names one table strips the table
// name from the columns of a top-level fragment (repost-public-sql.ts).
const selectCategoryRows = (db: Database, competitionId: string) =>
  db
    .select({
      ...getTableColumns(competitionCategories),
      todayWavePosition: sql<
        number | null
      >`${repostTodayWavePositionSql(competitionCategories.id)}`,
      todayPrice: sql<number | null>`${repostTodayPriceSql({
        id: competitionCategories.id,
        feeState: competitionCategories.feeState,
      })}`.mapWith((value) => (value === null ? null : Number(value))),
    })
    .from(competitionCategories)
    .where(eq(competitionCategories.competitionId, competitionId))
    .orderBy(asc(competitionCategories.position));

type CategoryRow = Awaited<ReturnType<typeof selectCategoryRows>>[number];

const toCategoryView = (
  row: CategoryRow,
  topics: CompetitionTopic[],
  waves: { position: number; amount: number; endsOn: string | null }[],
  prizes: PublicPrizeView[],
): RepostCategoryView => {
  const prizeTotals = prizeListTotals(prizes);
  const hasPrizeRows = prizes.length > 0;
  return {
    id: row.id,
    title: row.title,
    registrationEndAt: row.registrationEndAt,
    registrationEndHasTime: row.registrationEndHasTime,
    submissionDeadlineAt: row.submissionDeadlineAt,
    submissionDeadlineHasTime: row.submissionDeadlineHasTime,
    audience: row.audience,
    mode: row.mode,
    minTeamSize: row.minTeamSize,
    maxTeamSize: row.maxTeamSize,
    feeState: row.feeState,
    feeBasis: row.feeBasis,
    feeWaves: waves.map((wave) => ({
      amount: wave.amount,
      endsOn: wave.endsOn,
      isCurrent: wave.position === row.todayWavePosition,
    })),
    todayPrice: row.todayPrice,
    prizeTotalAmount: hasPrizeRows ? prizeTotals.totalAmount : row.prizeTotalAmount,
    prizeFirstAmount: hasPrizeRows ? prizeTotals.firstAmount : row.prizeFirstAmount,
    topics,
    description: row.description,
    minimumParticipantEntries: row.minimumParticipantEntries,
    resultAnnouncementAt: row.resultAnnouncementAt,
    cancelledAt: row.cancelledAt,
    cancellationReason: row.cancellationReason,
    prizes,
  };
};

const toPublicPrizeView = (prize: PublicPrizeView): PublicPrizeView => ({
  rankLabel: prize.rankLabel,
  title: prize.title,
  description: prize.description,
  cashAmount: prize.cashAmount,
  isCertificate: prize.isCertificate,
});

export const loadPublicCategoryViews = async (
  db: Database,
  competitionId: string,
): Promise<RepostCategoryView[]> => {
  const rows = await selectCategoryRows(db, competitionId);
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
  const prizeRows = await db
    .select({
      categoryId: competitionPrizes.categoryId,
      rankLabel: competitionPrizes.rankLabel,
      title: competitionPrizes.title,
      description: competitionPrizes.description,
      cashAmount: competitionPrizes.cashAmount,
      isCertificate: competitionPrizes.isCertificate,
    })
    .from(competitionPrizes)
    .where(
      and(
        eq(competitionPrizes.competitionId, competitionId),
        inArray(competitionPrizes.categoryId, categoryIds),
      ),
    )
    .orderBy(asc(competitionPrizes.sortOrder));

  return rows.map((row) =>
    toCategoryView(
      row,
      topicRows.filter((topic) => topic.categoryId === row.id).map((topic) => topic.topic),
      waveRows.filter((wave) => wave.categoryId === row.id),
      prizeRows.filter((prize) => prize.categoryId === row.id).map(toPublicPrizeView),
    ),
  );
};

/**
 * Everything the page of a published repost shows beyond the competition row: the shared values, the
 * images, the contacts and every cabang. The caller has already shown the repost is public, so this
 * read applies no visibility rule of its own.
 */
export const getPublicRepostDetail = async (
  competitionId: string,
  db: Database = getDb(),
): Promise<PublicRepostDetail | null> => {
  const [row] = await selectRepostColumns(db, competitionId);
  if (!row) return null;

  const [images, contacts, categories] = await Promise.all([
    listCompetitionImages(competitionId, db),
    selectContacts(db, competitionId),
    loadPublicCategoryViews(db, competitionId),
  ]);
  return { ...row, images, contacts, categories };
};

const selectTeaserColumns = (db: Database, competitionId: string) =>
  db
    .select({
      organizerLine: sql<string>`${repostOrganizerLineSql}`,
      locationCity: competitions.locationCity,
      claimedAt: competitions.claimedAt,
      hasRegistrationLink: sql<boolean>`${competitions.registrationUrl} is not null`,
    })
    .from(competitions)
    .where(eq(competitions.id, competitionId));

const selectFirstPosterId = async (db: Database, competitionId: string): Promise<string | null> => {
  const [row] = await db
    .select({ id: competitionImages.id })
    .from(competitionImages)
    .where(
      and(eq(competitionImages.competitionId, competitionId), eq(competitionImages.position, 0)),
    )
    .limit(1);
  return row?.id ?? null;
};

const selectTakedownContacts = (
  db: Database,
  competitionId: string,
): Promise<RepostTakedownContactView[]> =>
  db
    .select({
      id: competitionContacts.id,
      name: competitionContacts.name,
      roleLabel: competitionContacts.roleLabel,
    })
    .from(competitionContacts)
    .where(eq(competitionContacts.competitionId, competitionId))
    .orderBy(asc(competitionContacts.sortOrder));

const toTeaserCategoryView = (category: RepostCategoryView): RepostTeaserCategoryView => ({
  id: category.id,
  title: category.title,
  registrationEndAt: category.registrationEndAt,
  registrationEndHasTime: category.registrationEndHasTime,
  audience: category.audience,
  mode: category.mode,
  feeState: category.feeState,
  feeBasis: category.feeBasis,
  todayPrice: category.todayPrice,
  prizeTotalAmount: category.prizeTotalAmount,
  topics: category.topics,
});

/**
 * The part of a published repost that a visitor who is not signed in may see. The caller has
 * already shown the repost is public, so this read applies no visibility rule of its own.
 */
export const getPublicRepostTeaser = async (
  competitionId: string,
  db: Database = getDb(),
): Promise<PublicRepostTeaser | null> => {
  const [row] = await selectTeaserColumns(db, competitionId);
  if (!row) return null;

  const [firstPosterId, takedownContacts, categories] = await Promise.all([
    selectFirstPosterId(db, competitionId),
    selectTakedownContacts(db, competitionId),
    loadPublicCategoryViews(db, competitionId),
  ]);
  return {
    ...row,
    firstPosterId,
    takedownContacts,
    categories: categories.map(toTeaserCategoryView),
  };
};

/** True when a repost that was taken down is the competition that holds this address. */
export const isTakenDownRepostAt = async (
  institutionSlug: string,
  competitionSlug: string,
  db: Database = getDb(),
): Promise<boolean> => {
  const [row] = await db
    .select({ id: competitions.id })
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(
      and(
        eq(institutions.slug, institutionSlug),
        eq(competitions.slug, competitionSlug),
        isNull(competitions.deletedAt),
        isNotNull(competitions.takenDownAt),
      ),
    )
    .limit(1);
  return row !== undefined;
};

export type RedirectTarget = { institutionSlug: string; competitionSlug: string };

/** The current address of the competition an old address points at, when that competition is not deleted. */
export const findRedirectTarget = async (
  institutionSlug: string,
  competitionSlug: string,
  db: Database = getDb(),
): Promise<RedirectTarget | null> => {
  const [row] = await db
    .select({ institutionSlug: institutions.slug, competitionSlug: competitions.slug })
    .from(competitionAddressRedirects)
    .innerJoin(competitions, eq(competitions.id, competitionAddressRedirects.competitionId))
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(
      and(
        eq(competitionAddressRedirects.oldInstitutionSlug, institutionSlug),
        eq(competitionAddressRedirects.oldCompetitionSlug, competitionSlug),
        isNull(competitions.deletedAt),
      ),
    )
    .limit(1);
  return row ?? null;
};
