import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/competition-public-service");

import {
  and,
  arrayOverlaps,
  asc,
  desc,
  eq,
  gt,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  not,
  or,
  sql,
  type AnyColumn,
  type SQL,
  type SQLWrapper,
} from "drizzle-orm";
import {
  listCompetitionImages,
  type CompetitionImageView,
} from "@/server/competitions/competition-image-service";
import { getDb, type Database } from "@/server/db/client";
import { containsPattern, controlCharactersAsSpaces } from "@/server/db/like-pattern";
import { isUnshapedInstitutionFilter } from "@/server/competitions/public-listing-query";
import {
  competitionCategories,
  competitionCategoryTopics,
  competitions,
  competitionPrizes,
  competitionRegistrations,
  competitionResults,
  competitionRounds,
  competitionTopics,
  institutionSocialLinks,
  institutions,
  type CompetitionAudience,
  type CompetitionLocation,
  type CompetitionMode,
  type CompetitionTopic,
} from "@/server/db/schema";
import { isR2Available, generatePresignedGetUrl } from "@/server/storage/r2.client";
import { logger } from "@/lib/logger";
import { getMeilisearchClient } from "@/server/search/client";
import { isMeilisearchAvailable } from "@/server/search/availability";
import {
  COMPETITION_INDEX_NAME,
  type CompetitionIndexDocument,
} from "@/server/search/competition-index";
import { isCompetitionTopic } from "@/lib/competitions/topics";
import {
  hasSearchableQuery,
  isExpandedQuery,
  readSearchTerms,
  requiredSearchTerms,
  type SearchTerm,
} from "@/lib/competitions/search-word-groups";
import { parseAudienceFilterParam } from "@/lib/competitions/audiences";
import { isCompetitionLocation } from "@/lib/competitions/locations";
import {
  TEAM_SIZE_HIGHEST,
  TEAM_SIZE_LOWEST,
  isTeamRangeNarrowed,
  readTeamRange,
} from "@/lib/competitions/team-range";
import {
  FEE_HIGHEST,
  FEE_LOWEST,
  isFeeRangeNarrowed,
  readFeeRange,
  type FeeRange,
} from "@/lib/competitions/fee-range";
import { MAX_MINOR_UNIT_AMOUNT, type CurrencyCode } from "@/lib/finance/money";
import {
  deriveCompetitionPhaseByCabang,
  type CabangPhaseDates,
  type CompetitionPhase,
} from "@/lib/competitions/competition-phase";
import { listCompetitionContacts } from "@/server/competitions/competition-contacts-service";
import { resolveInstitutionMediaUrl } from "@/server/institution-workspace/institution-media-urls";
import {
  deriveCompetitionParticipationState,
  type CompetitionParticipationState,
} from "@/lib/competitions/competition-participation";
import { countCompetitionParticipantEntries } from "@/server/competitions/competition-participation-service";
import { prizeListTotals } from "@/lib/competitions/prize-list-totals";
import {
  loadPublicCategoryViews,
  type PublicPrizeView,
  type RepostCategoryView,
} from "@/server/reposts/repost-public-read";
import {
  cabangAnyPriceTodayMeetsSql,
  cabangCountsForPriceSql,
  cabangPhaseDatesSql,
  cabangRegistrationStartSql,
  cabangTodayPriceSql,
  cardPrizeAmountsSql,
  cardPrizeRowsSql,
  channelValueSql,
  listingResultAnnouncementSql,
  publicEventEndSql,
  publicEventStartSql,
  publicLocationCitySql,
  publicLocationSql,
  publicRegistrationStartSql,
  publicResultAnnouncementSql,
  repostLastKnownDayColumnSql,
  repostCategoryCountSql,
  coverImageKeySql,
  repostEveryCabangStatesPriceSql,
  repostFirstTopicSql,
  repostLowestPriceTodaySql,
  repostOrganizerLineSql,
  repostSharedModeSql,
  repostStatedPricesAllEqualSql,
  repostTopicTokensSql,
  searchableDescriptionSql,
  valuesStandOnRepostRowSql,
  type CardPrizeAmounts,
} from "@/server/reposts/repost-public-sql";
import { prizeRowsOfAmounts } from "@/server/reposts/repost-cabang-view";
import type { RepostPrizeRow } from "@/server/reposts/repost-category-fields";

export type PublicCompetitionChannel = (typeof competitions.$inferSelect)["channel"];

// Whether the competition has any published result. A correlated EXISTS rather than a join, so a
// listing page costs one extra scalar per row instead of a second query per competition. The outer
// reference must be the literal `competitions.id`, for the reason given in mfa-factor-sql.ts.
export const competitionHasPublishedResultSql = sql<boolean>`exists (
  select 1 from ${competitionResults}
  where ${competitionResults.competitionId} = competitions.id
    and ${competitionResults.resultStatus} = 'published'
)`;

const numberOrNull = (value: unknown): number | null => (value === null ? null : Number(value));

// Public listing columns — includes institution display name joined from the institutions table.
// The LISTING shows the fee, so it exposes fee_amount and fee_currency together, as the DETAIL
// projection below does (DEC-0166). A competition that holds cabang carries the fee facts of its
// cabang instead.
// isFeatured is exposed for placement UI.
const PUBLIC_LISTING_COLUMNS = {
  id: competitions.id,
  slug: competitions.slug,
  title: competitions.title,
  // The description of a repost waits behind sign in, and the list is read without a session.
  description: channelValueSql<string>(competitions.description, sql`''`),
  channel: competitions.channel,
  // A competition that holds cabang reads the values of its cabang: the first topic of the first
  // cabang and the mode they share. A repost also names its organiser in place of the house
  // workspace.
  primaryTopic: repostFirstTopicSql,
  mode: repostSharedModeSql,
  location: publicLocationSql,
  minTeamSize: sql<number | null>`null`.mapWith(numberOrNull),
  maxTeamSize: sql<number | null>`null`.mapWith(numberOrNull),
  registrationStartAt: publicRegistrationStartSql,
  registrationEndAt: competitions.registrationEndAt,
  // NULL on a hosted competition, whose item does not carry it.
  registrationEndHasTime: competitions.registrationEndHasTime,
  eventStartAt: publicEventStartSql,
  eventEndAt: publicEventEndSql,
  resultAnnouncementAt: listingResultAnnouncementSql,
  cancelledAt: competitions.cancelledAt,
  hasPublishedResult: competitionHasPublishedResultSql,
  publishedAt: competitions.publishedAt,
  createdAt: competitions.createdAt,
  updatedAt: competitions.updatedAt,
  isFeatured: competitions.isFeatured,
  institutionSlug: institutions.slug,
  institutionDisplayName: channelValueSql<string>(institutions.displayName, repostOrganizerLineSql),
  categoryCount: repostCategoryCountSql,
  feeAmount: sql<number | null>`null`.mapWith(numberOrNull),
  feeCurrency: sql<string | null>`null`,
  repostLowestPriceToday: sql<number | null>`${repostLowestPriceTodaySql}`.mapWith(numberOrNull),
  repostEveryCabangStatesPrice: repostEveryCabangStatesPriceSql,
  repostStatedPricesAllEqual: repostStatedPricesAllEqualSql,
  // The key of the card image of a competition, signed after the read and never put on the item.
  coverImageR2Key: coverImageKeySql,
  // The key of the logo a card shows, read in the listing query itself so a page of results costs
  // no further read.
  institutionLogoR2Key: institutions.logoR2Key,
  // NULL on a hosted competition, whose item carries neither cabang dates nor prize rows.
  cabangDates: cabangPhaseDatesSql,
  cardPrizeRows: cardPrizeRowsSql,
  cardPrizeAmounts: cardPrizeAmountsSql,
} as const;

type PublicListingRow = {
  id: string;
  slug: string;
  title: string;
  description: string;
  channel: PublicCompetitionChannel;
  categoryCount: number;
  feeAmount: number | null;
  feeCurrency: string | null;
  repostLowestPriceToday: number | null;
  repostEveryCabangStatesPrice: boolean;
  repostStatedPricesAllEqual: boolean;
  coverImageR2Key: string | null;
  primaryTopic: CompetitionTopic | null;
  mode: CompetitionMode | null;
  location: CompetitionLocation | null;
  minTeamSize: number | null;
  maxTeamSize: number | null;
  registrationStartAt: Date | null;
  registrationEndAt: Date | null;
  registrationEndHasTime: boolean | null;
  eventStartAt: Date | null;
  eventEndAt: Date | null;
  resultAnnouncementAt: Date | null;
  cancelledAt: Date | null;
  hasPublishedResult: boolean;
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  isFeatured: boolean;
  institutionSlug: string;
  institutionDisplayName: string;
  institutionLogoR2Key: string | null;
  cabangDates: CabangPhaseDates[] | null;
  cardPrizeRows: RepostPrizeRow[] | null;
  cardPrizeAmounts: CardPrizeAmounts | null;
};

// The rows a card of a repost shows: its stored rows, else rows made from its amounts.
const cardPrizeRowsOf = (
  storedRows: RepostPrizeRow[] | null,
  amounts: CardPrizeAmounts | null,
): RepostPrizeRow[] => {
  if (storedRows) return storedRows;
  return amounts ? prizeRowsOfAmounts(amounts) : [];
};

// Name the item by its institution's stored name, drop the key projection columns, and give only a
// repost its cabang dates and prize rows, so the public shape stays exactly PublicCompetitionItem.
const mapPublicListingRow = (
  row: PublicListingRow,
  institutionLogoUrl: string | null,
  coverImageUrl: string | null,
): PublicCompetitionItem => {
  const {
    institutionDisplayName,
    // Destructured only to keep the storage keys off the public item.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    institutionLogoR2Key: _institutionLogoR2Key,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    coverImageR2Key: _coverImageR2Key,
    cabangDates,
    cardPrizeRows,
    cardPrizeAmounts,
    registrationEndHasTime,
    ...rest
  } = row;
  const item = {
    ...rest,
    institutionName: institutionDisplayName,
    institutionLogoUrl,
    coverImageUrl,
  };
  if (row.channel === "hosted") return item;
  return {
    ...item,
    registrationEndHasTime,
    cabangDates: cabangDates ?? [],
    prizeRows: cardPrizeRowsOf(cardPrizeRows, cardPrizeAmounts),
  };
};

// Signs one URL per distinct logo key, so a page of cards from one organizer signs once. A logo that
// cannot be signed comes back null and is logged by resolveInstitutionMediaUrl, so the card shows
// its trophy and the page still renders. A signed address lasts READ_URL_EXPIRY_SECONDS in
// institution-media-urls.ts, which must stay longer than the longest page `revalidate` that
// serves a listing.
const signListingLogoUrls = async (
  logoKeys: (string | null)[],
): Promise<Map<string, string | null>> => {
  const distinctLogoKeys = new Set<string>();
  for (const logoKey of logoKeys) {
    if (logoKey) distinctLogoKeys.add(logoKey);
  }
  const signedUrls = new Map<string, string | null>();
  await Promise.all(
    [...distinctLogoKeys].map(async (logoKey) => {
      signedUrls.set(logoKey, await resolveInstitutionMediaUrl(logoKey));
    }),
  );
  return signedUrls;
};

const toPublicCompetitionItems = async (
  rows: PublicListingRow[],
): Promise<PublicCompetitionItem[]> => {
  const logoKeys = rows.map((row) => row.institutionLogoR2Key);
  const [signedLogoUrls, coverImageUrls] = await Promise.all([
    signListingLogoUrls(logoKeys),
    Promise.all(rows.map((row) => resolveOrganizerLogoUrl(row.coverImageR2Key))),
  ]);
  return rows.map((row, index) => {
    const logoKey = logoKeys[index];
    const logoUrl = logoKey ? (signedLogoUrls.get(logoKey) ?? null) : null;
    return mapPublicListingRow(row, logoUrl, coverImageUrls[index] ?? null);
  });
};

export type PublicCompetitionItem = {
  id: string;
  slug: string;
  title: string;
  // Empty on a repost.
  description: string;
  primaryTopic: CompetitionTopic | null;
  mode: CompetitionMode | null;
  location: CompetitionLocation | null;
  minTeamSize: number | null;
  maxTeamSize: number | null;
  registrationStartAt: Date | null;
  registrationEndAt: Date | null;
  eventStartAt: Date | null;
  eventEndAt: Date | null;
  resultAnnouncementAt: Date | null;
  cancelledAt: Date | null;
  hasPublishedResult: boolean;
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  isFeatured: boolean;
  institutionSlug: string;
  // On a repost, the organiser line it names.
  institutionName: string;
  institutionLogoUrl: string | null;
  channel: PublicCompetitionChannel;
  // The number of cabang lomba, 0 on a competition that holds none.
  categoryCount: number;
  // A hosted competition's fee as stored, NULL and 0 both meaning free. A competition that holds
  // cabang has no fee and no team sizes of its own: its cabang carry them.
  feeAmount: number | null;
  feeCurrency: string | null;
  // The fee facts today across the cabang of a competition that holds cabang: the lowest price any
  // states (0 when free, null when none states one), whether every cabang states one, and whether
  // the stated prices are all one amount. False and null on a competition that holds none.
  repostLowestPriceToday: number | null;
  repostEveryCabangStatesPrice: boolean;
  repostStatedPricesAllEqual: boolean;
  // A signed address for the first image of a repost, null on a hosted competition.
  coverImageUrl: string | null;
  // Whether the close names a clock time, the dates of each cabang and the first prize rows of a
  // repost. A hosted competition carries none of these keys.
  registrationEndHasTime?: boolean | null;
  cabangDates?: CabangPhaseDates[];
  prizeRows?: RepostPrizeRow[];
};

export type PublicListingSort = "deadline_asc" | "deadline_desc" | "created_desc";

export type PublicListingFilters = {
  q?: string;
  // Set by the program-facing search and never read from a request address: each term of q must
  // match on its own, apart from a general word beside another one, and the description of a repost,
  // which that answer hides, matches whole words of letters only.
  textMatch?: "by_word";
  // Topic tokens, in the order picked. A competition matches when it carries any of them. Anything
  // unknown is dropped.
  topics?: readonly string[];
  mode?: string;
  status?: string;
  teamSize?: string;
  teamMin?: string;
  teamMax?: string;
  // Whole rupiah from 0 to 250000 on a step of 25000. Anything else is read as its end of the track.
  feeMin?: string;
  feeMax?: string;
  // One of online, offline or hybrid. Anything else is ignored.
  location?: string;
  // Comma separated audience values. Anything unknown is dropped.
  audience?: string;
  institutionSlug?: string;
  sort?: string;
  page?: number;
  limit?: number;
};

export type PublicListingResult = {
  data: PublicCompetitionItem[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    searchEngine: "meilisearch" | "db";
  };
};

export const PUBLIC_LISTING_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;

// No listing this product will ever serve has enough rows to fill this many pages even at the
// smallest page size — at MAX_PAGE_SIZE that is 5,000,000 rows. It exists purely to keep `offset`
// (below) inside what both engines behind this function can accept: an unclamped page number
// reached Postgres as an OFFSET past bigint range and Postgres answered with a 500 instead of an
// empty page. `Number.isFinite` does not catch this — a huge but finite value like 1e20 survives
// it and only loses precision, it does not become non-finite.
const MAX_PAGE = 100_000;

const resolveSort = (raw: string | undefined): PublicListingSort => {
  if (raw === "deadline_asc" || raw === "deadline_desc" || raw === "created_desc") return raw;
  return "created_desc";
};

const resolveLimit = (raw: number | undefined): number => {
  if (!raw || !Number.isFinite(raw) || raw < 1) return PUBLIC_LISTING_PAGE_SIZE;
  return Math.min(raw, MAX_PAGE_SIZE);
};

const resolvePage = (raw: number | undefined): number => {
  if (!raw || !Number.isFinite(raw) || raw < 1) return 1;
  return Math.min(Math.floor(raw), MAX_PAGE);
};

// What it means for a competition to be publicly visible, stated once. The detail page applies
// exactly these conditions, and buildPublicListingCondition builds on them for the listing, its
// count, Meilisearch hydration, the featured rail and the sitemap, so they are defined here rather
// than repeated where one copy could silently drift from the others.
//
// The institution clause is the reason this exists: a suspended institution has no public
// footprint. Its own page is already withheld, and its competitions are withheld with it.
// Suspension is the operational takedown axis, distinct from unpublishing (which the organizer
// controls and which cancels every registration) — withholding here changes public visibility
// only and leaves competition status, registrations, and results untouched.
//
// A taken-down repost stays a published row, so the takedown is its own term here.
//
// Callers must join `institutions`. Meilisearch carries no suspension field, so the search path
// enforces this at DB hydration, the same way it re-checks published status rather than trusting
// the index.
export const buildPublicVisibilityCondition = (): SQL =>
  and(
    eq(competitions.status, "published"),
    isNull(competitions.deletedAt),
    isNull(competitions.takenDownAt),
    isNull(institutions.suspendedAt),
  )!;

// The condition for every public read that lists competitions. A frozen competition and one
// waiting for the date check are off the list, but their detail page stays reachable with its
// registration closed, so the detail keeps buildPublicVisibilityCondition and does not use this.
export const buildPublicListingCondition = (): SQL =>
  and(
    buildPublicVisibilityCondition(),
    isNull(competitions.frozenAt),
    isNull(competitions.dateCheckRequiredAt),
  )!;

// Featured-first sort: applies to all sort modes so featured competitions are always
// visually prominent regardless of the secondary sort criterion chosen by the caller.
const FEATURED_SORT_EXPRS = [
  desc(competitions.isFeatured),
  sql`${competitions.featuredOrder} ASC NULLS LAST`,
] as const;

// The id ends every order, so two rows that tie on the sort keep one order over all pages.
const buildDbOrderBy = (sort: PublicListingSort) => {
  if (sort === "deadline_asc")
    return [
      ...FEATURED_SORT_EXPRS,
      sql`${competitions.registrationEndAt} ASC NULLS LAST`,
      asc(competitions.id),
    ];
  if (sort === "deadline_desc")
    return [...FEATURED_SORT_EXPRS, desc(competitions.registrationEndAt), asc(competitions.id)];
  return [...FEATURED_SORT_EXPRS, desc(competitions.createdAt), asc(competitions.id)]; // created_desc default
};

// One condition for both kinds of row. A competition matches a narrowing filter on its cabang when
// any one of its cabang matches, so a cabang without the filtered field never matches.
const forEitherChannel = (hosted: SQL, repost: SQL): SQL =>
  or(
    and(eq(competitions.channel, "hosted"), hosted),
    and(ne(competitions.channel, "hosted"), repost),
  )!;

// True when any cabang of the outer competition meets the condition, which is written on the columns
// of competition_categories. The outer reference is the literal `competitions.id`, for the reason
// given above competitionHasPublishedResultSql.
const anyCabangMeets = (condition: SQL): SQL => sql`exists (
  select 1 from ${competitionCategories}
  where ${competitionCategories.competitionId} = competitions.id
    and ${condition}
)`;

// A question about a value a repost's cabang hold for themselves: asked of the competition row while
// it holds the value, else of any one cabang.
const onRowOrAnyCabang = (rowCondition: SQL, cabangCondition: SQL): SQL =>
  or(
    and(valuesStandOnRepostRowSql, rowCondition),
    and(not(valuesStandOnRepostRowSql), anyCabangMeets(cabangCondition)),
  )!;

// Registration-phase filter. Absent/unknown status returns the default "hide expired" clause,
// so the un-filtered listing is unchanged. Only status="closed" surfaces past-deadline
// competitions. "closing" = under 7 days left, matching the competition card badge window. Open
// and closing ask one cabang for both its start and its close. Upcoming asks the start on the
// competition row or of any one cabang (onRowOrAnyCabang). Closed and the default read the close of
// the whole competition, which is kept equal to its latest cabang close.
/**
 * The registration phase a list filters on, read against `now` (the database clock unless a caller
 * names a moment): upcoming, open, closing within seven days, closed, all, or by default not closed.
 * The saved page filters with it too, so a lomba sits in the same phase on both lists.
 */
export const buildStatusCondition = (status: string | undefined, now: SQL = sql`now()`): SQL => {
  const start = competitions.registrationStartAt;
  const end = competitions.registrationEndAt;
  const cabangEnd = competitionCategories.registrationEndAt;
  const closingFrom = sql`${now} + interval '7 days'`;
  const cabangStarted = or(
    isNull(cabangRegistrationStartSql),
    lte(cabangRegistrationStartSql, now),
  )!;
  if (status === "upcoming") {
    const rowStartsLater = and(isNotNull(start), gt(start, now))!;
    const cabangStartsLater = gt(competitionCategories.registrationStartAt, now);
    return onRowOrAnyCabang(rowStartsLater, cabangStartsLater);
  }
  if (status === "open") {
    return anyCabangMeets(and(cabangStarted, gte(cabangEnd, closingFrom))!);
  }
  if (status === "closing") {
    return anyCabangMeets(and(cabangStarted, gte(cabangEnd, now), lt(cabangEnd, closingFrom))!);
  }
  if (status === "closed") {
    return and(isNotNull(end), lt(end, now))!;
  }
  // "all" spans every registration phase, including finished competitions. The organizer's own
  // public page uses it: a finished competition is the record participants come back to.
  if (status === "all") {
    return sql`true`;
  }
  return or(isNull(end), gte(end, now))!;
};

// A team competition that leaves its minimum empty still needs a team.
const DEFAULT_TEAM_MINIMUM = 2;

// Team-size range filter (DB-only; the Meilisearch index carries no team columns). The range is
// read through readTeamRange, which also turns an old `mode` or `teamSize` link into a range, so
// this is the only team filter. A competition shows when the sizes it allows overlap the range:
// 1 to 1 for individual, its minimum (2 when empty) to its maximum for team, and 1 to its maximum
// for both. An empty maximum has no upper bound, and so does a range ending at the top of the
// track. A competition with no mode allows no known size and never matches.
export const buildTeamRangeCondition = (filters: PublicListingFilters): SQL | undefined => {
  const range = readTeamRange(filters);
  if (!isTeamRangeNarrowed(range)) return undefined;
  return buildTeamRangeConditionOn(range, HOSTED_TEAM_COLUMNS);
};

type TeamColumns = { mode: AnyColumn; minTeamSize: AnyColumn; maxTeamSize: AnyColumn };

const HOSTED_TEAM_COLUMNS: TeamColumns = {
  mode: competitions.mode,
  minTeamSize: competitions.minTeamSize,
  maxTeamSize: competitions.maxTeamSize,
};

const CABANG_TEAM_COLUMNS: TeamColumns = {
  mode: competitionCategories.mode,
  minTeamSize: competitionCategories.minTeamSize,
  maxTeamSize: competitionCategories.maxTeamSize,
};

// The team range rule, written on the mode and size columns it is read from: the ones of a hosted
// competition, or the ones of a cabang.
const buildTeamRangeConditionOn = (
  range: ReturnType<typeof readTeamRange>,
  { mode, minTeamSize, maxTeamSize }: TeamColumns,
): SQL => {
  const reachesRangeStart = or(isNull(maxTeamSize), gte(maxTeamSize, range.min))!;

  const individualFits = range.min <= TEAM_SIZE_LOWEST ? eq(mode, "individual") : undefined;
  const bothFits = and(eq(mode, "both"), reachesRangeStart)!;

  const teamStartsInsideRange =
    range.max === TEAM_SIZE_HIGHEST
      ? undefined
      : or(
          DEFAULT_TEAM_MINIMUM <= range.max ? isNull(minTeamSize) : undefined,
          lte(minTeamSize, range.max),
        );
  const teamFits = and(eq(mode, "team"), teamStartsInsideRange, reachesRangeStart)!;

  return or(individualFits, bothFits, teamFits)!;
};

const buildListingTeamRangeCondition = (filters: PublicListingFilters): SQL | undefined => {
  const range = readTeamRange(filters);
  if (!isTeamRangeNarrowed(range)) return undefined;
  return anyCabangMeets(buildTeamRangeConditionOn(range, CABANG_TEAM_COLUMNS));
};

// Fee filter (DB-only; the Meilisearch index carries no fee). Paid and free are the two halves of
// isPaidCompetition (@/lib/competitions/paid-competition), restated in SQL: paid is a fee above 0
// that is a safe integer, and free is everything else, null included, so every row falls under
// exactly one. The list item carries the fee since DEC-0323. This half reads the competition's own
// fee column, and a competition that holds cabang is filtered on the prices of its cabang waves
// instead (buildListingFeeCondition).
const buildPaidFeeCondition = (): SQL =>
  and(gt(competitions.feeAmount, 0), lte(competitions.feeAmount, MAX_MINOR_UNIT_AMOUNT))!;

const buildFreeFeeCondition = (): SQL =>
  or(
    isNull(competitions.feeAmount),
    lte(competitions.feeAmount, 0),
    gt(competitions.feeAmount, MAX_MINOR_UNIT_AMOUNT),
  )!;

// The range is stated in whole rupiah, which are the stored unit only because IDR has exponent 0
// (CURRENCY_EXPONENTS in @/lib/finance/money). The currency clause keeps an amount in another
// currency from being compared in the wrong unit.
const FEE_RANGE_CURRENCY: CurrencyCode = "IDR";

const buildPaidFeeRangeCondition = (fee: FeeRange): SQL => {
  const startsAtLowerEnd = fee.min > FEE_LOWEST ? gte(competitions.feeAmount, fee.min) : undefined;
  const endsAtUpperEnd = fee.max < FEE_HIGHEST ? lte(competitions.feeAmount, fee.max) : undefined;
  return and(
    buildPaidFeeCondition(),
    eq(competitions.feeCurrency, FEE_RANGE_CURRENCY),
    startsAtLowerEnd,
    endsAtUpperEnd,
  )!;
};

// A range that starts at Gratis includes the free competitions, and one that also ends at Gratis
// holds nothing else.
export const buildFeeCondition = (filters: PublicListingFilters): SQL | undefined => {
  const fee = readFeeRange(filters);
  if (!isFeeRangeNarrowed(fee)) return undefined;
  if (fee.max === FEE_LOWEST) return buildFreeFeeCondition();
  if (fee.min === FEE_LOWEST) return or(buildFreeFeeCondition(), buildPaidFeeRangeCondition(fee))!;
  return buildPaidFeeRangeCondition(fee);
};

// A cabang charges what is in force today: one price on a hosted cabang, one or more rows on a repost
// cabang. A cabang with no price today is in no fee range, free or paid, and so is one whose fee is
// not stated or whose price does not count (cabangCountsForPriceSql).
const PRICED_CABANG = {
  id: competitionCategories.id,
  feeState: competitionCategories.feeState,
};

// The lowest price of today is 0 for a free cabang and for one with a row of 0 in force.
const buildCabangFreeCondition = (): SQL =>
  anyCabangMeets(and(cabangCountsForPriceSql, sql`${cabangTodayPriceSql(PRICED_CABANG)} = 0`)!);

const buildCabangPaidRangeCondition = (fee: FeeRange): SQL => {
  const liesInRange = (price: SQLWrapper): SQL => {
    const startsAtLowerEnd = fee.min > FEE_LOWEST ? sql`${price} >= ${fee.min}` : undefined;
    const endsAtUpperEnd = fee.max < FEE_HIGHEST ? sql`${price} <= ${fee.max}` : undefined;
    return and(sql`${price} > 0`, startsAtLowerEnd, endsAtUpperEnd)!;
  };
  return anyCabangMeets(
    and(
      cabangCountsForPriceSql,
      eq(competitionCategories.feeState, "stated"),
      cabangAnyPriceTodayMeetsSql(PRICED_CABANG, liesInRange),
    )!,
  );
};

const buildCabangFeeCondition = (fee: FeeRange): SQL => {
  if (fee.max === FEE_LOWEST) return buildCabangFreeCondition();
  if (fee.min === FEE_LOWEST)
    return or(buildCabangFreeCondition(), buildCabangPaidRangeCondition(fee))!;
  return buildCabangPaidRangeCondition(fee);
};

const buildListingFeeCondition = (filters: PublicListingFilters): SQL | undefined => {
  const fee = readFeeRange(filters);
  if (!isFeeRangeNarrowed(fee)) return undefined;
  return buildCabangFeeCondition(fee);
};

// Location filter (DB-only; the Meilisearch index carries no location). One chosen value shows only
// competitions stored with that value: online is online only, offline is offline only and hybrid is
// hybrid only. The value is parsed here with the enum guard, so a raw API value never reaches the
// database, and anything unknown is ignored. A competition with no location never matches. A repost
// whose cabang hold their own places matches through any one of them.
const readLocationFilter = (filters: PublicListingFilters): CompetitionLocation | null =>
  isCompetitionLocation(filters.location) ? filters.location : null;

export const buildLocationCondition = (filters: PublicListingFilters): SQL | undefined => {
  const chosen = readLocationFilter(filters);
  if (!chosen) return undefined;
  return onRowOrAnyCabang(
    eq(competitions.location, chosen),
    eq(competitionCategories.location, chosen),
  );
};

// Audience filter (DB-only). The ticked levels narrow the list to competitions tagged with any of
// them, and Umum is always included, so a competition tagged Umum shows whatever is ticked. Ticking
// only Umum, or only values that are unknown, narrows nothing. A competition with no audience
// never matches a narrowed list.
export const buildAudienceCondition = (filters: PublicListingFilters): SQL | undefined => {
  const levels = parseAudienceFilterParam(filters.audience);
  if (levels.length === 0) return undefined;
  return arrayOverlaps(competitions.audience, [...levels, "umum"]);
};

const buildListingAudienceCondition = (filters: PublicListingFilters): SQL | undefined => {
  const levels = parseAudienceFilterParam(filters.audience);
  if (levels.length === 0) return undefined;
  return anyCabangMeets(arrayOverlaps(competitionCategories.audience, [...levels, "umum"]));
};

// Meili routing (spec §6): the index lacks registrationStartAt, team-size, location, audience and
// fee fields, so an active status, a narrowed team range, a location, a narrowing audience or a fee
// filter forces the DB path to avoid partial filtering + count drift.
// A token-less query is also kept off the search path (it would placeholder-match everything).
export const resolveUseSearch = (filters: PublicListingFilters, meiliAvailable: boolean): boolean =>
  // The search engine also matches the beginning of a word in a repost's description.
  filters.textMatch !== "by_word" &&
  hasSearchableQuery(filters.q) &&
  meiliAvailable &&
  !filters.status &&
  !isTeamRangeNarrowed(readTeamRange(filters)) &&
  readLocationFilter(filters) === null &&
  parseAudienceFilterParam(filters.audience).length === 0 &&
  !isFeeRangeNarrowed(readFeeRange(filters));

const readPickedTopics = (filters: PublicListingFilters): CompetitionTopic[] => {
  const picked = (filters.topics ?? []).filter(isCompetitionTopic);
  return [...new Set(picked)];
};

const buildTopicCondition = (filters: PublicListingFilters): SQL | undefined => {
  const pickedTopics = readPickedTopics(filters);
  if (pickedTopics.length === 0) return undefined;
  const cabangHasTopic = sql`exists (
    select 1 from ${competitionCategoryTopics}
    where ${competitionCategoryTopics.categoryId} = ${competitionCategories.id}
      and ${inArray(competitionCategoryTopics.topic, pickedTopics)}
  )`;
  return anyCabangMeets(cabangHasTopic);
};

// A competition is also found by the title of any of its cabang, and a repost by the organiser it
// names. A repost is found by the description of each cabang too, and by the one on its row only
// while the values stand there, because a save leaves that text on the row afterwards. The list
// hands none of these texts out, and a search reads a repost's ones without the words that could
// piece together a way to reach the organiser.
const buildTextCondition = (term: string): SQL => {
  const titleMatches = ilike(competitions.title, term);
  const anyCabangTitleMatches = anyCabangMeets(ilike(competitionCategories.title, term));
  const repostRowDescriptionMatches = ilike(
    searchableDescriptionSql(competitions.description),
    term,
  );
  const repostCabangDescriptionMatches = ilike(
    searchableDescriptionSql(competitionCategories.description),
    term,
  );
  return forEitherChannel(
    or(titleMatches, ilike(competitions.description, term), anyCabangTitleMatches)!,
    or(
      titleMatches,
      and(valuesStandOnRepostRowSql, repostRowDescriptionMatches),
      ilike(competitions.organizerDisplayName, term),
      anyCabangTitleMatches,
      anyCabangMeets(repostCabangDescriptionMatches),
    )!,
  );
};

const WORD_PART_SEPARATOR_PATTERN = /[^\p{L}\p{N}]+/u;

// In a repost's hidden descriptions a digit and a part of a word never match, so a phone number or a
// link cannot be found piece by piece, and a caller can still test a whole word of letters.
const LETTERS_ONLY_PATTERN = /^\p{L}+$/u;

// The pattern is a word of letters only, or a choice between words of the word list, so no typed
// text reaches it as regular expression syntax.
const buildWholeWordCondition = (text: AnyColumn | SQL, pattern: string): SQL =>
  sql`${text} ~* ${`\\m${pattern}\\M`}`;

// A whole word of a hidden description, read without the words searchableDescriptionSql takes out.
// Cleaning a text is slow, so the column is asked first and only a text that holds the pattern is
// cleaned.
const buildHiddenWordCondition = (description: AnyColumn, pattern: string): SQL =>
  and(
    buildWholeWordCondition(description, pattern),
    buildWholeWordCondition(searchableDescriptionSql(description), pattern),
  )!;

// True when one hidden description of a repost meets the condition: the row's while the values stand
// there, or one cabang's.
const anyRepostDescriptionMeets = (conditionOn: (description: AnyColumn) => SQL): SQL =>
  or(
    and(valuesStandOnRepostRowSql, conditionOn(competitions.description)),
    anyCabangMeets(conditionOn(competitionCategories.description)),
  )!;

// Undefined when the word holds a number, which leaves the descriptions out for that word. All parts
// of the word stand in one text.
const buildRepostDescriptionCondition = (word: string): SQL | undefined => {
  const parts = word.split(WORD_PART_SEPARATOR_PATTERN).filter(Boolean);
  if (!parts.every((part) => LETTERS_ONLY_PATTERN.test(part))) return undefined;
  const everyPartStandsIn = (column: AnyColumn): SQL =>
    and(...parts.map((part) => buildHiddenWordCondition(column, part)))!;
  return anyRepostDescriptionMeets(everyPartStandsIn);
};

// The fields one word is looked for in, any of which finds the competition. A hosted competition is
// found by the name of its institution, as a repost is by the organiser it names. The institution on
// a repost's row is not its organiser, so it is not read there.
const buildWordFieldsCondition = (
  standsIn: (column: AnyColumn) => SQL,
  hiddenDescriptionCondition: SQL | undefined,
): SQL => {
  const titleMatches = standsIn(competitions.title);
  const anyCabangTitleMatches = anyCabangMeets(standsIn(competitionCategories.title));
  return forEitherChannel(
    or(
      titleMatches,
      anyCabangTitleMatches,
      standsIn(competitions.description),
      standsIn(institutions.displayName),
    )!,
    or(
      titleMatches,
      anyCabangTitleMatches,
      standsIn(competitions.organizerDisplayName),
      hiddenDescriptionCondition,
    )!,
  );
};

// A word that is not listed, found anywhere inside a public text.
const buildWordCondition = (word: string): SQL => {
  const term = containsPattern(word);
  return buildWordFieldsCondition(
    (column) => ilike(column, term),
    buildRepostDescriptionCondition(word),
  );
};

// A word of a listed term, found from the start of a word in a public text and as a whole word in a
// hidden one. It holds letters only, so it carries no regular expression syntax.
const buildListedWordCondition = (word: string): SQL =>
  buildWordFieldsCondition(
    (column) => sql`${column} ~* ${`\\m${word}`}`,
    buildRepostDescriptionCondition(word),
  );

// Any of the words as a whole word. A text may break a term over two lines, so a space of the word
// list matches any run of white space.
const buildOtherWordsCondition = (otherWords: readonly string[]): SQL => {
  const wordPatterns = otherWords.map((word) => word.replaceAll(" ", "\\s+"));
  const anyOfTheWords = `(?:${wordPatterns.join("|")})`;
  return buildWordFieldsCondition(
    (column) => buildWholeWordCondition(column, anyOfTheWords),
    anyRepostDescriptionMeets((description) =>
      buildHiddenWordCondition(description, anyOfTheWords),
    ),
  );
};

// Each word of a listed term matches by itself, so the words may stand apart.
const buildTermCondition = ({ typed, listedTerm, otherWords }: SearchTerm): SQL => {
  if (listedTerm === null) return buildWordCondition(typed);
  const listedWordConditions = listedTerm.split(" ").map(buildListedWordCondition);
  const everyListedWordMatches = and(...listedWordConditions)!;
  return or(everyListedWordMatches, buildOtherWordsCondition(otherWords))!;
};

const buildEveryTermCondition = (q: string): SQL => {
  const terms = readSearchTerms(q);
  return and(...requiredSearchTerms(terms).map(buildTermCondition))!;
};

// The search for programs, and a search of the site with a listed word, ask for every term. Every
// other search of the site asks for the whole typed text.
const buildQueryCondition = (q: string, textMatch: PublicListingFilters["textMatch"]): SQL => {
  const matchesTermByTerm = textMatch === "by_word" || isExpandedQuery(q);
  if (matchesTermByTerm) return buildEveryTermCondition(q);
  return buildTextCondition(containsPattern(q.trim()));
};

const buildDbWhere = (filters: PublicListingFilters) => {
  const conditions = [buildPublicListingCondition(), buildStatusCondition(filters.status)];

  if (filters.q?.trim()) {
    if (hasSearchableQuery(filters.q)) {
      conditions.push(buildQueryCondition(filters.q, filters.textMatch));
    } else {
      // Token-less query (punctuation/symbols only) cannot match any competition.
      conditions.push(sql`false`);
    }
  }
  const topicCondition = buildTopicCondition(filters);
  if (topicCondition) {
    conditions.push(topicCondition);
  }
  const teamRangeCondition = buildListingTeamRangeCondition(filters);
  if (teamRangeCondition) {
    conditions.push(teamRangeCondition);
  }
  const feeCondition = buildListingFeeCondition(filters);
  if (feeCondition) {
    conditions.push(feeCondition);
  }
  const locationCondition = buildLocationCondition(filters);
  if (locationCondition) {
    conditions.push(locationCondition);
  }
  const audienceCondition = buildListingAudienceCondition(filters);
  if (audienceCondition) {
    conditions.push(audienceCondition);
  }
  if (filters.institutionSlug) {
    conditions.push(eq(institutions.slug, filters.institutionSlug.trim().toLowerCase()));
  }

  return and(...conditions);
};

const listFromDb = async (
  filters: PublicListingFilters,
  db: Database,
): Promise<PublicListingResult> => {
  const sort = resolveSort(filters.sort);
  const limit = resolveLimit(filters.limit);
  const page = resolvePage(filters.page);
  const offset = (page - 1) * limit;

  const where = buildDbWhere(filters);
  const orderBy = buildDbOrderBy(sort);

  const rows = await db
    .select(PUBLIC_LISTING_COLUMNS)
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(where)
    .orderBy(...orderBy)
    .limit(limit)
    .offset(offset);

  const [countRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(where);

  const total = countRow?.count ?? 0;

  return {
    data: await toPublicCompetitionItems(rows),
    meta: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      searchEngine: "db",
    },
  };
};

const listFromMeilisearch = async (
  filters: PublicListingFilters,
  db: Database,
): Promise<PublicListingResult> => {
  const sort = resolveSort(filters.sort);
  const limit = resolveLimit(filters.limit);
  const page = resolvePage(filters.page);
  const offset = (page - 1) * limit;

  const client = getMeilisearchClient();
  const index = client.index<CompetitionIndexDocument>(COMPETITION_INDEX_NAME);

  // Build Meilisearch filter expression
  // Epoch seconds — deadline field stored as UNIX epoch; unquoted numeric comparison required.
  const epochNow = Math.floor(Date.now() / 1000);
  const filterParts: string[] = [
    'status = "published"',
    // Hide competitions whose registration deadline has passed. Null deadline = no deadline.
    `(deadline >= ${epochNow} OR deadline IS NULL)`,
  ];
  const pickedTopics = readPickedTopics(filters);
  if (pickedTopics.length > 0) {
    const quotedTopics = pickedTopics.map((topic) => `"${topic}"`).join(",");
    filterParts.push(`topics IN [${quotedTopics}]`);
  }
  if (filters.institutionSlug) {
    filterParts.push(`institutionSlug = "${filters.institutionSlug.trim().toLowerCase()}"`);
  }

  // Build Meilisearch sort expression — featured-first prepended to all sort modes.
  const meiliSecondary =
    sort === "deadline_asc"
      ? "deadline:asc"
      : sort === "deadline_desc"
        ? "deadline:desc"
        : "createdAt:desc";
  const meiliSort = ["isFeatured:desc", "featuredOrder:asc", meiliSecondary];

  const searchResult = await index.search(filters.q ?? "", {
    filter: filterParts.join(" AND "),
    sort: meiliSort,
    limit,
    offset,
  });

  const ids = searchResult.hits.map((h) => h.id);
  const total = searchResult.estimatedTotalHits ?? 0;

  if (ids.length === 0) {
    return {
      data: [],
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        searchEngine: "meilisearch",
      },
    };
  }

  // Hydrate from DB — re-apply the listing condition + deadline guards so Meilisearch results are
  // not trusted as the source of truth. Competitions unpublished, frozen, waiting for the date
  // check, whose deadline passed, or whose organizer was suspended between indexing and query
  // execution are filtered out here.
  const rows = await db
    .select(PUBLIC_LISTING_COLUMNS)
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(
      and(
        buildPublicListingCondition(),
        inArray(competitions.id, ids),
        or(
          isNull(competitions.registrationEndAt),
          gte(competitions.registrationEndAt, sql`now()`),
        )!,
      ),
    );

  // Preserve Meilisearch result order.
  const rowById = new Map(rows.map((r) => [r.id, r]));
  const orderedRows = ids
    .map((id) => rowById.get(id))
    .filter((r): r is PublicListingRow => Boolean(r));

  return {
    data: await toPublicCompetitionItems(orderedRows),
    meta: { total, page, limit, totalPages: Math.ceil(total / limit), searchEngine: "meilisearch" },
  };
};

const withControlCharactersAsSpaces = (filters: PublicListingFilters): PublicListingFilters => ({
  ...filters,
  q: filters.q && controlCharactersAsSpaces(filters.q),
  location: filters.location && controlCharactersAsSpaces(filters.location),
  institutionSlug: filters.institutionSlug && controlCharactersAsSpaces(filters.institutionSlug),
});

const emptyListingOf = (filters: PublicListingFilters): PublicListingResult => ({
  data: [],
  meta: {
    total: 0,
    page: resolvePage(filters.page),
    limit: resolveLimit(filters.limit),
    totalPages: 0,
    searchEngine: "db",
  },
});

export const listPublicCompetitions = async (
  requestedFilters: PublicListingFilters,
  db: Database = getDb(),
): Promise<PublicListingResult> => {
  const filters = withControlCharactersAsSpaces(requestedFilters);
  // The institution is written into the filter text of the search engine, so only a slug goes on.
  if (isUnshapedInstitutionFilter(filters.institutionSlug)) return emptyListingOf(filters);

  const useSearch = resolveUseSearch(filters, isMeilisearchAvailable());
  // The index holds no word list, so a search with a listed word reads the database first.
  const wordListResult =
    useSearch && isExpandedQuery(filters.q ?? "") ? await listFromDb(filters, db) : undefined;
  // The total decides and not the rows of the page, so an empty page of a search the database answers
  // never comes from the search server.
  if (wordListResult && wordListResult.meta.total > 0) return wordListResult;

  if (useSearch) {
    try {
      const meiliResult = await listFromMeilisearch(filters, db);
      // Only trust Meilisearch results when the index actually hydrated rows from the DB.
      // Meili's estimatedTotalHits can be non-zero while DB hydration yields nothing — a stale
      // index (competition re-indexed under a different id, or indexed before a change) reports
      // a phantom count with an empty grid. Check the hydrated data, not the estimate, and fall
      // through to DB ILIKE search when nothing hydrated.
      if (meiliResult.data.length > 0) return meiliResult;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.warn("competition-public-listing.meilisearch-fallback", {
        reason: errorMessage,
        q: filters.q,
      });
    }
  } else if (filters.q && !isMeilisearchAvailable()) {
    logger.warn("competition-public-listing.meilisearch-unavailable", {
      reason: "MEILISEARCH_HOST not configured",
      q: filters.q,
    });
  }

  return wordListResult ?? listFromDb(filters, db);
};

// Featured competitions for the homepage. Same listing condition + live-deadline guards as the
// public listing, restricted to is_featured, ordered by featured_order (NULLS LAST). No paging
// — the homepage renders a small fixed set.
export const listFeaturedCompetitions = async (
  limit = 6,
  db: Database = getDb(),
): Promise<PublicCompetitionItem[]> => {
  const rows = await db
    .select(PUBLIC_LISTING_COLUMNS)
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(
      and(
        buildPublicListingCondition(),
        eq(competitions.isFeatured, true),
        or(
          isNull(competitions.registrationEndAt),
          gte(competitions.registrationEndAt, sql`now()`),
        )!,
      ),
    )
    .orderBy(sql`${competitions.featuredOrder} ASC NULLS LAST`, desc(competitions.createdAt))
    .limit(limit);

  return toPublicCompetitionItems(rows);
};

// ── Detail ────────────────────────────────────────────────────────────────────

export type RegistrationCTAState = "open" | "closed" | "not_yet_open";

export const deriveCTAState = (
  startAt: Date | null,
  endAt: Date | null,
  now: Date = new Date(),
  cancelledAt: Date | null = null,
  closedForReview: boolean = false,
): RegistrationCTAState => {
  if (cancelledAt || closedForReview) return "closed";
  if (!startAt || !endAt) return "closed";
  if (now < startAt) return "not_yet_open";
  if (now <= endAt) return "open";
  return "closed";
};

const PUBLIC_DETAIL_COLUMNS = {
  id: competitions.id,
  slug: competitions.slug,
  title: competitions.title,
  // The description and the guidebook link of a repost wait behind sign in, and this read takes no
  // session.
  description: channelValueSql<string>(competitions.description, sql`''`),
  channel: competitions.channel,
  mode: repostSharedModeSql,
  categoryCount: repostCategoryCountSql,
  cabangTopics: sql<CompetitionTopic[]>`${repostTopicTokensSql}`,
  cabangLowestPriceToday: sql<number | null>`${repostLowestPriceTodaySql}`.mapWith(numberOrNull),
  cabangEveryStatesPrice: repostEveryCabangStatesPriceSql,
  cabangPricesAllEqual: repostStatedPricesAllEqualSql,
  location: publicLocationSql,
  locationCity: publicLocationCitySql,
  guidebookUrl: channelValueSql<string | null>(competitions.guidebookUrl, sql`null`),
  audience: sql<CompetitionAudience[] | null>`null`.mapWith(competitions.audience),
  minTeamSize: sql<number | null>`null`.mapWith(numberOrNull),
  maxTeamSize: sql<number | null>`null`.mapWith(numberOrNull),
  registrationStartAt: publicRegistrationStartSql,
  registrationEndAt: competitions.registrationEndAt,
  eventStartAt: publicEventStartSql,
  eventEndAt: publicEventEndSql,
  resultAnnouncementAt: publicResultAnnouncementSql,
  // Read for the phase and not returned.
  cabangDates: cabangPhaseDatesSql,
  // The day itself, for the page of a signed-in visitor. No listing read selects it.
  lastKnownDayAt: repostLastKnownDayColumnSql,
  minimumParticipantEntries: competitions.minimumParticipantEntries,
  participationConfirmedAt: competitions.participationConfirmedAt,
  cancelledAt: competitions.cancelledAt,
  cancellationReason: competitions.cancellationReason,
  feeAmount: sql<number | null>`null`.mapWith(numberOrNull),
  feeCurrency: sql<string | null>`null`,
  eligibilityNote: competitions.eligibilityNote,
  publishedAt: competitions.publishedAt,
  frozenAt: competitions.frozenAt,
  dateCheckRequiredAt: competitions.dateCheckRequiredAt,
  institutionId: institutions.id,
  institutionSlug: institutions.slug,
  institutionDisplayName: institutions.displayName,
  institutionIsHouseWorkspace: institutions.isHouseWorkspace,
  institutionLogoR2Key: institutions.logoR2Key,
  institutionAbout: institutions.about,
  // The institution's contact details are deliberately NOT read here. They are gated on
  // verification status and on the viewer (institution-public-service.ts), and this endpoint is
  // unauthenticated and has no viewer to gate on, so it could only ever return them to everyone,
  // which is the exposure the gate exists to close. The competition's own contact, read above, is a
  // different field, public by the terms and the privacy policy.
  institutionWebsiteUrl: institutions.websiteUrl,
} as const;

const LOGO_GET_URL_EXPIRY_SECONDS = 3600;

// Sign a fresh GET URL for the organizer logo at render time (private R2 object). Returns null when
// no logo is stored, storage is unconfigured, or signing fails — the UI falls back to a placeholder.
const resolveOrganizerLogoUrl = async (logoR2Key: string | null): Promise<string | null> => {
  if (!logoR2Key || !isR2Available()) return null;
  try {
    return await generatePresignedGetUrl(logoR2Key, LOGO_GET_URL_EXPIRY_SECONDS);
  } catch {
    return null;
  }
};

export type PublicContactView = { id: string; name: string; roleLabel: string; phone: string };

const readPublicContacts = async (
  competitionId: string,
  db: Database,
): Promise<PublicContactView[]> => {
  const contacts = await listCompetitionContacts(competitionId, db);
  return contacts.map(({ id, name, roleLabel, phone }) => ({ id, name, roleLabel, phone }));
};

export type PublicCompetitionDetail = {
  id: string;
  slug: string;
  title: string;
  description: string;
  channel: PublicCompetitionChannel;
  topics: CompetitionTopic[];
  mode: CompetitionMode | null;
  location: CompetitionLocation | null;
  locationCity: string | null;
  guidebookUrl: string | null;
  // A label only: it never gates registration (DEC-0106). Null when the host has not filled it,
  // and on a competition that holds cabang, whose cabang carry it with the team sizes and the fee.
  audience: CompetitionAudience[] | null;
  minTeamSize: number | null;
  maxTeamSize: number | null;
  registrationStartAt: Date | null;
  registrationEndAt: Date | null;
  eventStartAt: Date | null;
  eventEndAt: Date | null;
  // The date the organizer committed to announcing results, if they set one.
  resultAnnouncementAt: Date | null;
  // A repost only: the end of its last known day, for the page of a signed-in visitor. Null when
  // none is known.
  lastKnownDayAt?: Date | null;
  minimumParticipantEntries: number | null;
  participationConfirmedAt: Date | null;
  cancelledAt: Date | null;
  cancellationReason: string | null;
  participantEntryCount: number;
  participationState: CompetitionParticipationState;
  feeAmount: number | null;
  feeCurrency: string | null;
  eligibilityNote: string | null;
  // The contact persons of a hosted competition in the host's order. Empty for a repost.
  contacts: PublicContactView[];
  publishedAt: Date | null;
  registrantCount: number;
  prizes: PublicPrizeView[];
  // Sum of the cash of every prize of the competition, in every cabang (display only). Null when no
  // prize carries a cash amount.
  prizePoolTotal: number | null;
  rounds: Array<{
    title: string;
    description: string | null;
    startsAt: Date | null;
    endsAt: Date | null;
    platformLabel: string | null;
  }>;
  organizer: {
    slug: string;
    name: string;
    // True for the workspace that holds reposts. Its name and its page are never shown.
    isHouseWorkspace: boolean;
    logoUrl: string | null;
    about: string | null;
    websiteUrl: string | null;
    socialLinks: Array<{ platform: string; url: string }>;
  };
  ctaState: RegistrationCTAState;
  // Where the competition is in its lifecycle, derived at read time from the dates above and
  // whether results have been published. Display only — it authorizes nothing.
  phase: CompetitionPhase;
  // Staff froze the competition for review. The reason is never exposed.
  underReview: boolean;
  // A lift left the competition waiting for its organizer to move the registration close.
  registrationPaused: boolean;
  // Every cabang of a hosted competition in position order, empty for a repost and for a competition
  // that holds none.
  cabang: RepostCategoryView[];
  // Null when the competition holds no cabang.
  cabangFeeFacts: {
    lowestPriceToday: number | null;
    everyCabangStatesPrice: boolean;
    statedPricesAllEqual: boolean;
  } | null;
  // The posters of a hosted competition in order, empty for a repost, whose page reads its own.
  images: CompetitionImageView[];
};

// Count of confirmed registration rows for the public "terdaftar" figure. Team submission writes
// one row per member, so this remains the physical-person count shown by the existing UI. Minimum
// participation uses countCompetitionParticipantEntries instead, where one team is one entry.
export const countPublicRegistrants = async (
  competitionId: string,
  db: Database = getDb(),
): Promise<number> => {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        eq(competitionRegistrations.status, "confirmed"),
      ),
    );
  return row?.count ?? 0;
};

// Whether any result for this competition has been published. Only the existence of a published
// result is read — never its contents, which stay candidate-scoped — because all the public phase
// needs to know is whether the organizer has announced anything yet.
export const hasPublishedCompetitionResult = async (
  competitionId: string,
  db: Database = getDb(),
): Promise<boolean> => {
  const [row] = await db
    .select({ id: competitionResults.id })
    .from(competitionResults)
    .where(
      and(
        eq(competitionResults.competitionId, competitionId),
        eq(competitionResults.resultStatus, "published"),
      ),
    )
    .limit(1);
  return row !== undefined;
};

// A hosted competition has no last known day, so its detail carries no such key.
const lastKnownDayFieldOf = (
  channel: PublicCompetitionChannel,
  lastKnownDayAt: Date | null,
): Pick<PublicCompetitionDetail, "lastKnownDayAt"> =>
  channel === "hosted" ? {} : { lastKnownDayAt };

/** The id and title of a publicly visible competition at this address, or null. */
export const findPublicCompetition = async (
  { institutionSlug, slug }: { institutionSlug: string; slug: string },
  db: Database = getDb(),
): Promise<{ id: string; title: string } | null> => {
  const [row] = await db
    .select({ id: competitions.id, title: competitions.title })
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(
      and(
        buildPublicVisibilityCondition(),
        eq(competitions.slug, slug),
        eq(institutions.slug, institutionSlug),
      ),
    );
  return row ?? null;
};

export const getPublicCompetitionDetail = async (
  institutionSlug: string,
  competitionSlug: string,
  db: Database = getDb(),
): Promise<PublicCompetitionDetail | null> => {
  const [row] = await db
    .select(PUBLIC_DETAIL_COLUMNS)
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(
      and(
        buildPublicVisibilityCondition(),
        eq(competitions.slug, competitionSlug),
        eq(institutions.slug, institutionSlug),
      ),
    );

  if (!row) return null;

  const [
    registrantCount,
    participantEntryCount,
    hasPublishedResult,
    logoUrl,
    socialLinks,
    prizes,
    rounds,
    topicRows,
  ] = await Promise.all([
    countPublicRegistrants(row.id, db),
    countCompetitionParticipantEntries(row.id, db),
    hasPublishedCompetitionResult(row.id, db),
    resolveOrganizerLogoUrl(row.institutionLogoR2Key),
    db
      .select({ platform: institutionSocialLinks.platform, url: institutionSocialLinks.url })
      .from(institutionSocialLinks)
      .where(eq(institutionSocialLinks.institutionId, row.institutionId)),
    db
      .select({
        rankLabel: competitionPrizes.rankLabel,
        title: competitionPrizes.title,
        description: competitionPrizes.description,
        cashAmount: competitionPrizes.cashAmount,
        isCertificate: competitionPrizes.isCertificate,
      })
      .from(competitionPrizes)
      .where(eq(competitionPrizes.competitionId, row.id))
      .orderBy(asc(competitionPrizes.sortOrder)),
    db
      .select({
        title: competitionRounds.title,
        description: competitionRounds.description,
        startsAt: competitionRounds.startsAt,
        endsAt: competitionRounds.endsAt,
        platformLabel: competitionRounds.platformLabel,
      })
      .from(competitionRounds)
      .where(eq(competitionRounds.competitionId, row.id))
      .orderBy(asc(competitionRounds.sortOrder)),
    db
      .select({ topic: competitionTopics.topic })
      .from(competitionTopics)
      .where(eq(competitionTopics.competitionId, row.id))
      .orderBy(asc(competitionTopics.position)),
  ]);
  const holdsCabang = row.categoryCount > 0;
  const topics = holdsCabang ? row.cabangTopics : topicRows.map((r) => r.topic);
  const cabang =
    row.channel === "hosted" && holdsCabang ? await loadPublicCategoryViews(db, row.id) : [];
  const images = row.channel === "hosted" ? await listCompetitionImages(row.id, db) : [];
  const contacts = row.channel === "hosted" ? await readPublicContacts(row.id, db) : [];
  const cabangFeeFacts = holdsCabang
    ? {
        lowestPriceToday: row.cabangLowestPriceToday,
        everyCabangStatesPrice: row.cabangEveryStatesPrice,
        statedPricesAllEqual: row.cabangPricesAllEqual,
      }
    : null;
  const prizePoolTotal = prizeListTotals(prizes).totalAmount;
  const underReview = row.frozenAt !== null;
  const registrationPaused = row.dateCheckRequiredAt !== null && row.frozenAt === null;

  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    channel: row.channel,
    topics,
    mode: row.mode,
    location: row.location,
    locationCity: row.locationCity,
    guidebookUrl: row.guidebookUrl,
    audience: row.audience,
    minTeamSize: row.minTeamSize,
    maxTeamSize: row.maxTeamSize,
    registrationStartAt: row.registrationStartAt,
    registrationEndAt: row.registrationEndAt,
    eventStartAt: row.eventStartAt,
    eventEndAt: row.eventEndAt,
    resultAnnouncementAt: row.resultAnnouncementAt,
    ...lastKnownDayFieldOf(row.channel, row.lastKnownDayAt),
    minimumParticipantEntries: row.minimumParticipantEntries,
    participationConfirmedAt: row.participationConfirmedAt,
    cancelledAt: row.cancelledAt,
    cancellationReason: row.cancellationReason,
    feeAmount: row.feeAmount,
    feeCurrency: row.feeCurrency,
    eligibilityNote: row.eligibilityNote,
    contacts,
    publishedAt: row.publishedAt,
    registrantCount,
    participantEntryCount,
    participationState: deriveCompetitionParticipationState({
      minimumParticipantEntries: row.minimumParticipantEntries,
      registrationEndAt: row.registrationEndAt,
      participationConfirmedAt: row.participationConfirmedAt,
      eventStartAt: row.eventStartAt,
      cancelledAt: row.cancelledAt,
      participantEntryCount,
    }),
    prizes,
    prizePoolTotal,
    rounds,
    organizer: {
      slug: row.institutionSlug,
      name: row.institutionDisplayName,
      isHouseWorkspace: row.institutionIsHouseWorkspace,
      logoUrl,
      about: row.institutionAbout,
      websiteUrl: row.institutionWebsiteUrl,
      socialLinks,
    },
    ctaState: deriveCTAState(
      row.registrationStartAt,
      row.registrationEndAt,
      new Date(),
      row.cancelledAt,
      underReview || registrationPaused,
    ),
    underReview,
    registrationPaused,
    phase: deriveCompetitionPhaseByCabang({
      cancelledAt: row.cancelledAt,
      registrationStartAt: row.registrationStartAt,
      registrationEndAt: row.registrationEndAt,
      eventStartAt: row.eventStartAt,
      eventEndAt: row.eventEndAt,
      resultAnnouncementAt: row.resultAnnouncementAt,
      hasPublishedResult,
      cabangDates: row.cabangDates,
    }),
    cabang,
    cabangFeeFacts,
    images,
  };
};

/** One competition detail page in the sitemap. */
export type SitemapCompetitionEntry = {
  institutionSlug: string;
  slug: string;
  updatedAt: Date;
};

/**
 * Every competition detail page a crawler is invited to fetch.
 *
 * Publication state is decided by `buildPublicListingCondition`, the same predicate the listing
 * uses — so a draft, an archived competition, a soft-deleted one, a frozen one, one waiting for the
 * date check and anything belonging to a suspended organizer are excluded by the WHERE clause, not
 * by a filter applied to rows the query already returned. Reusing it is what stops the sitemap and
 * the listing from disagreeing about what is on the list.
 */
export const listSitemapCompetitions = async (
  db: Database = getDb(),
): Promise<SitemapCompetitionEntry[]> => {
  const rows = await db
    .select({
      institutionSlug: institutions.slug,
      slug: competitions.slug,
      updatedAt: competitions.updatedAt,
    })
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(buildPublicListingCondition());

  return rows.map((row) => ({
    institutionSlug: row.institutionSlug,
    slug: row.slug,
    updatedAt: row.updatedAt,
  }));
};
