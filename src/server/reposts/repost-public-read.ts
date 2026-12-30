import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-public-read");

import { and, asc, eq, getTableColumns, inArray, isNotNull, isNull, min, sql } from "drizzle-orm";
import { prizeListTotals } from "@/lib/competitions/prize-list-totals";
import { holdsLinkOrPhoneNumberInPlace } from "@/lib/reposts/repost-prize-text";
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
  repostGuidebookFiles,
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
  hostedTodayPriceSql,
  hostedTodayWavePositionSql,
  publicLocationCitySql,
  repostOrganizerLineSql,
  repostTodayAmountSql,
  repostWaveInForceSql,
  todayWibDateSql,
} from "@/server/reposts/repost-public-sql";
import {
  cabangDateColumns,
  holdsSignUpPath,
  type RepostCabangInput,
} from "@/server/reposts/repost-category-fields";
import { loadRepostCategories } from "@/server/reposts/repost-category-store";
import { viewRepostCabang } from "@/server/reposts/repost-cabang-view";
import {
  loadRepostGuidebooks,
  type RepostGuidebookInput,
} from "@/server/reposts/repost-guidebook-list";
import { loadRepostStages, type RepostStageInput } from "@/server/reposts/repost-stages";

type FeeState = (typeof competitionCategories.$inferSelect)["feeState"];
type FeeBasis = (typeof competitionCategories.$inferSelect)["feeBasis"];
type SourcePlatform = (typeof competitions.$inferSelect)["sourcePlatform"];

export type RepostFeeWaveView = {
  amount: number;
  // The last WIB calendar day of this price as YYYY-MM-DD, null for the open-ended wave.
  endsOn: string | null;
  // In force today, which can be true for several rows of a repost cabang.
  isCurrent: boolean;
  // Only a repost price holds one.
  name?: string | null;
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

/** A cabang of a repost with the link, dates and place that hold for it. */
export type RepostCabangView = RepostCategoryView & {
  registrationUrl: string | null;
  registrationInstructions: string | null;
  registrationStartAt: Date | null;
  eventStartAt: Date | null;
  eventEndAt: Date | null;
  location: CompetitionLocation | null;
  locationCity: string | null;
  // True when the rows in force today hold different amounts.
  hasOtherPricesToday: boolean;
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
  // Set once an organiser claimed the repost and it moved into their workspace.
  claimedAt: Date | null;
  // False for a repost the Instagram worker made, so the page names no source account for it.
  showsInfoSource: boolean;
  images: CompetitionImageView[];
  contacts: RepostContactView[];
  categories: RepostCabangView[];
  stages: RepostStageInput[];
  guidebooks: PublicGuidebookView[];
};

export type PublicGuidebookView = {
  name: string;
  url: string | null;
  file: { id: string; uploadedAt: Date } | null;
};

export type RepostTeaserCategoryView = Pick<
  RepostCabangView,
  | "id"
  | "title"
  | "registrationEndAt"
  | "registrationEndHasTime"
  | "audience"
  | "mode"
  | "feeState"
  | "feeBasis"
  | "todayPrice"
  | "topics"
  | "prizes"
  | "registrationStartAt"
  | "eventStartAt"
  | "eventEndAt"
  | "location"
  | "locationCity"
  | "hasOtherPricesToday"
>;

export type RepostTakedownContactView = Pick<RepostContactView, "id" | "name" | "roleLabel">;

/**
 * What the page of a published repost shows a visitor who is not signed in. It holds no link that
 * leaves for the organiser, no phone number, no description, no text on how to register, no
 * guidebook and no poster address, so a page built from it cannot show one. It does hold the
 * Hadiah rows, in which the repost save refuses a link or a phone number.
 */
export type PublicRepostTeaser = {
  organizerLine: string;
  locationCity: string | null;
  claimedAt: Date | null;
  showsInfoSource: boolean;
  // A cabang has a sign-up link or a text on how to register.
  hasRegistration: boolean;
  firstPosterId: string | null;
  takedownContacts: RepostTakedownContactView[];
  categories: RepostTeaserCategoryView[];
  stages: RepostStageInput[];
};

// IS DISTINCT FROM, because a repost that a person started has no origin.
const showsInfoSourceSql = sql<boolean>`${competitions.repostOrigin} IS DISTINCT FROM 'instagram_worker'`;

const selectRepostColumns = (db: Database, competitionId: string) =>
  db
    .select({
      organizerLine: sql<string>`${repostOrganizerLineSql}`,
      organizerWebsiteUrl: competitions.organizerWebsiteUrl,
      sourcePlatform: competitions.sourcePlatform,
      sourcePlatformOther: competitions.sourcePlatformOther,
      sourceAccount: competitions.sourceAccount,
      sourceTakenOn: competitions.sourceTakenOn,
      claimedAt: competitions.claimedAt,
      showsInfoSource: showsInfoSourceSql,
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

// The channel whose price rule a cabang is read by. A hosted cabang has one price in force, a repost
// cabang can have several.
type PriceChannel = "hosted" | "repost";

const TODAY_PRICE_SQL_BY_CHANNEL: Record<PriceChannel, typeof hostedTodayPriceSql> = {
  hosted: hostedTodayPriceSql,
  repost: (category) => repostTodayAmountSql(category, min),
};

// The price columns are nested in another template: a select that names one table strips the table
// name from the columns of a top-level fragment (repost-public-sql.ts).
const selectCategoryRows = (db: Database, competitionId: string, channel: PriceChannel) =>
  db
    .select({
      ...getTableColumns(competitionCategories),
      todayWavePosition: sql<
        number | null
      >`${hostedTodayWavePositionSql(competitionCategories.id)}`,
      todayPrice: sql<number | null>`${TODAY_PRICE_SQL_BY_CHANNEL[channel]({
        id: competitionCategories.id,
        feeState: competitionCategories.feeState,
      })}`.mapWith((value) => (value === null ? null : Number(value))),
    })
    .from(competitionCategories)
    .where(eq(competitionCategories.competitionId, competitionId))
    .orderBy(asc(competitionCategories.position));

type CategoryRow = Awaited<ReturnType<typeof selectCategoryRows>>[number];

const selectFeeWaveRows = (db: Database, categoryIds: string[]) =>
  db
    .select({
      ...getTableColumns(competitionCategoryFeeWaves),
      isInForceOnRepost: sql<boolean>`${repostWaveInForceSql(
        competitionCategoryFeeWaves.categoryId,
        todayWibDateSql,
      )}`,
    })
    .from(competitionCategoryFeeWaves)
    .where(inArray(competitionCategoryFeeWaves.categoryId, categoryIds))
    .orderBy(asc(competitionCategoryFeeWaves.position));

type FeeWaveRow = Awaited<ReturnType<typeof selectFeeWaveRows>>[number];

const toFeeWaveView = (
  row: CategoryRow,
  wave: FeeWaveRow,
  channel: PriceChannel,
): RepostFeeWaveView => {
  const { amount, endsOn, name, position, isInForceOnRepost } = wave;
  if (channel === "repost") return { amount, endsOn, name, isCurrent: isInForceOnRepost };
  return { amount, endsOn, isCurrent: position === row.todayWavePosition };
};

const toCategoryView = (
  row: CategoryRow,
  topics: CompetitionTopic[],
  feeWaves: RepostFeeWaveView[],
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
    feeWaves,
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

const loadCategoryViews = async (
  db: Database,
  competitionId: string,
  channel: PriceChannel,
): Promise<RepostCategoryView[]> => {
  const rows = await selectCategoryRows(db, competitionId, channel);
  if (rows.length === 0) return [];

  const categoryIds = rows.map((row) => row.id);
  const topicRows = await db
    .select()
    .from(competitionCategoryTopics)
    .where(inArray(competitionCategoryTopics.categoryId, categoryIds))
    .orderBy(asc(competitionCategoryTopics.position));
  const waveRows = await selectFeeWaveRows(db, categoryIds);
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
      waveRows
        .filter((wave) => wave.categoryId === row.id)
        .map((wave) => toFeeWaveView(row, wave, channel)),
      prizeRows.filter((prize) => prize.categoryId === row.id).map(toPublicPrizeView),
    ),
  );
};

/** The cabang of a hosted competition in position order. */
export const loadPublicCategoryViews = (
  db: Database,
  competitionId: string,
): Promise<RepostCategoryView[]> => loadCategoryViews(db, competitionId, "hosted");

const selectGuidebookFiles = (db: Database, competitionId: string) =>
  db
    .select({ id: repostGuidebookFiles.id, uploadedAt: repostGuidebookFiles.uploadedAt })
    .from(repostGuidebookFiles)
    .where(eq(repostGuidebookFiles.competitionId, competitionId));

// A repost keeps its prizes as text, so a row names no rank, no cash and no certificate.
const toTextPrizeView = (prize: { title: string; description: string }): PublicPrizeView => ({
  rankLabel: null,
  title: prize.title,
  description: prize.description === "" ? null : prize.description,
  cashAmount: null,
  isCertificate: false,
});

const toRepostCabangView = (
  category: RepostCategoryView,
  viewed: RepostCabangInput,
): RepostCabangView => ({
  ...category,
  ...cabangDateColumns(viewed),
  description: viewed.description,
  registrationUrl: viewed.registrationUrl ?? null,
  registrationInstructions: viewed.registrationInstructions ?? null,
  location: viewed.location ?? null,
  locationCity: viewed.locationCity ?? null,
  prizes: (viewed.prizes ?? []).map(toTextPrizeView),
  prizeTotalAmount: null,
  prizeFirstAmount: null,
  hasOtherPricesToday: holdsOtherPricesToday(category.feeWaves),
});

const holdsOtherPricesToday = (feeWaves: readonly RepostFeeWaveView[]): boolean => {
  const amountsInForce = feeWaves.filter((wave) => wave.isCurrent).map((wave) => wave.amount);
  return new Set(amountsInForce).size > 1;
};

// Every cabang of a repost with the values that hold for it, whether they stand on the repost row or
// on the cabang (repost-cabang-view.ts).
const loadPublicRepostCabang = async (
  db: Database,
  competitionId: string,
): Promise<RepostCabangView[]> => {
  const [repost] = await db.select().from(competitions).where(eq(competitions.id, competitionId));
  if (!repost) return [];

  const [categories, storedCabang] = await Promise.all([
    loadCategoryViews(db, competitionId, "repost"),
    loadRepostCategories(db, competitionId),
  ]);
  const viewedCabang = viewRepostCabang(repost, storedCabang);

  // Both lists are in position order, so an index names the same cabang in each.
  return categories.flatMap((category, position) => {
    const viewed = viewedCabang[position];
    return viewed ? [toRepostCabangView(category, viewed)] : [];
  });
};

const loadPublicGuidebooks = async (
  db: Database,
  competitionId: string,
): Promise<PublicGuidebookView[]> => {
  const [guidebooks, files] = await Promise.all([
    loadRepostGuidebooks(db, competitionId),
    selectGuidebookFiles(db, competitionId),
  ]);
  const toView = ({ name, url, fileId }: RepostGuidebookInput): PublicGuidebookView => ({
    name,
    url,
    file: files.find((file) => file.id === fileId) ?? null,
  });
  return guidebooks.map(toView);
};

// In order of the first day, and for one day in the stored order.
const loadPublicRepostStages = async (
  db: Database,
  competitionId: string,
): Promise<RepostStageInput[]> => {
  const stages = await loadRepostStages(db, competitionId);
  return [...stages].sort((first, second) => first.startDate.localeCompare(second.startDate));
};

/**
 * Everything the page of a published repost shows beyond the competition row: the shared values, the
 * images, the contacts, every cabang and the guidebooks. The caller has already shown the repost is
 * public, so this read applies no visibility rule of its own.
 */
export const getPublicRepostDetail = async (
  competitionId: string,
  db: Database = getDb(),
): Promise<PublicRepostDetail | null> => {
  const [row] = await selectRepostColumns(db, competitionId);
  if (!row) return null;

  const [images, contacts, categories, stages, guidebooks] = await Promise.all([
    listCompetitionImages(competitionId, db),
    selectContacts(db, competitionId),
    loadPublicRepostCabang(db, competitionId),
    loadPublicRepostStages(db, competitionId),
    loadPublicGuidebooks(db, competitionId),
  ]);
  return { ...row, images, contacts, categories, stages, guidebooks };
};

const selectTeaserColumns = (db: Database, competitionId: string) =>
  db
    .select({
      organizerLine: sql<string>`${repostOrganizerLineSql}`,
      locationCity: sql<string | null>`${publicLocationCitySql}`,
      claimedAt: competitions.claimedAt,
      showsInfoSource: showsInfoSourceSql,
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

// A visitor who is not signed in gets no place that holds a link or a phone number.
const signedOutPlaceOf = (place: string | null): string | null =>
  place !== null && holdsLinkOrPhoneNumberInPlace(place) ? null : place;

const toTeaserCategoryView = (category: RepostCabangView): RepostTeaserCategoryView => ({
  id: category.id,
  title: category.title,
  registrationEndAt: category.registrationEndAt,
  registrationEndHasTime: category.registrationEndHasTime,
  audience: category.audience,
  mode: category.mode,
  feeState: category.feeState,
  feeBasis: category.feeBasis,
  todayPrice: category.todayPrice,
  topics: category.topics,
  prizes: category.prizes,
  registrationStartAt: category.registrationStartAt,
  eventStartAt: category.eventStartAt,
  eventEndAt: category.eventEndAt,
  location: category.location,
  locationCity: signedOutPlaceOf(category.locationCity),
  hasOtherPricesToday: category.hasOtherPricesToday,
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

  const [firstPosterId, takedownContacts, categories, stages] = await Promise.all([
    selectFirstPosterId(db, competitionId),
    selectTakedownContacts(db, competitionId),
    loadPublicRepostCabang(db, competitionId),
    loadPublicRepostStages(db, competitionId),
  ]);
  return {
    ...row,
    locationCity: signedOutPlaceOf(row.locationCity),
    hasRegistration: categories.some(holdsSignUpPath),
    firstPosterId,
    takedownContacts,
    categories: categories.map(toTeaserCategoryView),
    stages,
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
