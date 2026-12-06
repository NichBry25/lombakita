import { and, not, or, sql, type AnyColumn, type SQL, type SQLWrapper } from "drizzle-orm";
import {
  competitionCategories,
  competitionCategoryFeeWaves,
  competitionCategoryTopics,
  competitionRepostImages,
  competitions,
  type CompetitionMode,
  type CompetitionTopic,
} from "@/server/db/schema";

/**
 * The SQL every public read of a competition that holds cabang shares, so each fact is written once:
 * a repost always holds cabang, and a hosted competition reads its cabang through the same fragments.
 * Every fragment is correlated to the outer competitions row through the literal `competitions.id`,
 * for the reason given in mfa-factor-sql.ts. A select that names only one table strips the table
 * name from the columns of a top-level fragment, so a fragment is nested in another `sql` template,
 * or the select joins a second table, wherever it is used as a selected field of a single-table query.
 */

/** The organiser a repost names: its display name, or the source account when the name is empty. */
export const repostOrganizerLineSql = sql<string>`coalesce(nullif(${competitions.organizerDisplayName}, ''), ${competitions.sourceAccount})`;

/**
 * Every topic token of every cabang, each once, in the order a reader meets them: by cabang
 * position, then by topic position. Empty when the repost has none.
 */
export const repostTopicTokensSql = sql<string[]>`coalesce((
  select array_agg(first_seen.topic order by first_seen.category_position, first_seen.topic_position)
  from (
    select distinct on (${competitionCategoryTopics.topic})
      ${competitionCategoryTopics.topic}::text as topic,
      ${competitionCategories.position} as category_position,
      ${competitionCategoryTopics.position} as topic_position
    from ${competitionCategories}
    inner join ${competitionCategoryTopics}
      on ${competitionCategoryTopics.categoryId} = ${competitionCategories.id}
    where ${competitionCategories.competitionId} = competitions.id
    order by ${competitionCategoryTopics.topic}, ${competitionCategories.position}, ${competitionCategoryTopics.position}
  ) first_seen
), '{}'::text[])`;

/** The mode every cabang has in common, or NULL when one has none or they differ. */
export const repostSharedModeSql = sql<CompetitionMode | null>`(
  select case
    when count(*) = count(${competitionCategories.mode})
      and count(distinct ${competitionCategories.mode}) = 1
    then (array_agg(${competitionCategories.mode}))[1]
  end
  from ${competitionCategories}
  where ${competitionCategories.competitionId} = competitions.id
)`;

/** The first topic of the first cabang, the one a card names a repost by. */
export const repostFirstTopicSql = sql<CompetitionTopic | null>`(
  select ${competitionCategoryTopics.topic}
  from ${competitionCategories}
  inner join ${competitionCategoryTopics}
    on ${competitionCategoryTopics.categoryId} = ${competitionCategories.id}
  where ${competitionCategories.competitionId} = competitions.id
    and ${competitionCategories.position} = 0
    and ${competitionCategoryTopics.position} = 0
)`;

export const repostCategoryCountSql = sql<number>`(
  select count(*)::int
  from ${competitionCategories}
  where ${competitionCategories.competitionId} = competitions.id
)`;

/** True when the outer competition holds at least one cabang. */
export const competitionHasCabangSql = sql<boolean>`exists (
  select 1
  from ${competitionCategories}
  where ${competitionCategories.competitionId} = competitions.id
)`;

/** The titles of every cabang in position order, empty when the competition holds none. */
export const cabangTitlesInOrderSql = sql<string[]>`coalesce((
  select array_agg(${competitionCategories.title} order by ${competitionCategories.position})
  from ${competitionCategories}
  where ${competitionCategories.competitionId} = competitions.id
), '{}'::text[])`;

/** The storage key of the card image, the image at position 0. */
export const repostCoverImageKeySql = sql<string | null>`(
  select ${competitionRepostImages.r2Key}
  from ${competitionRepostImages}
  where ${competitionRepostImages.competitionId} = competitions.id
    and ${competitionRepostImages.position} = 0
)`;

/** The calendar date in WIB, which is UTC plus 7 hours all year. */
export const todayWibDateSql = sql`((now() at time zone 'UTC') + interval '7 hours')::date`;

/** The calendar date in WIB of an instant. The instant goes in as text, because a Date in a raw SQL template has no column type to be encoded by. */
export const wibDateOfInstantSql = (instant: Date): SQL =>
  sql`((${instant.toISOString()}::timestamptz at time zone 'UTC') + interval '7 hours')::date`;

/**
 * The position of the fee wave a cabang charges on a WIB date: a wave is in force while the date is
 * on or before its end date, and the one with the earliest such end date wins, else the wave with no
 * end date, which also holds after the cabang's close. NULL when the cabang holds no wave.
 */
export const waveInForcePositionSql = (categoryId: AnyColumn, wibDate: SQL): SQL<number | null> =>
  sql<number | null>`(
  select ${competitionCategoryFeeWaves.position}
  from ${competitionCategoryFeeWaves}
  where ${competitionCategoryFeeWaves.categoryId} = ${categoryId}
    and (${competitionCategoryFeeWaves.endsOn} is null
      or ${competitionCategoryFeeWaves.endsOn} >= ${wibDate})
  order by ${competitionCategoryFeeWaves.endsOn} asc nulls last
  limit 1
)`;

/**
 * The position of the fee wave a cabang charges today: the one with the earliest end date that is
 * not before today, else the open-ended one, else NULL.
 */
export const repostTodayWavePositionSql = (categoryId: AnyColumn): SQL<number | null> =>
  waveInForcePositionSql(categoryId, todayWibDateSql);

/**
 * What a cabang charges today in whole rupiah: 0 when it is free, the amount of today's wave when
 * the fee is stated, NULL otherwise. A stated fee with no current wave has no current price.
 */
export const repostTodayPriceSql = (category: {
  id: AnyColumn;
  feeState: AnyColumn;
}): SQL<number | null> => sql<number | null>`(
  case
    when ${category.feeState} = 'free' then 0
    when ${category.feeState} = 'stated' then (
      select ${competitionCategoryFeeWaves.amount}
      from ${competitionCategoryFeeWaves}
      where ${competitionCategoryFeeWaves.categoryId} = ${category.id}
        and ${competitionCategoryFeeWaves.position} = ${repostTodayWavePositionSql(category.id)}
    )
  end
)`;

// One row per cabang of the outer repost, holding what that cabang charges today. A stated cabang
// whose waves have all ended holds NULL, the same as one that states nothing.
const cabangTodayPricesSql = sql`(
  select ${repostTodayPriceSql({
    id: competitionCategories.id,
    feeState: competitionCategories.feeState,
  })} as price
  from ${competitionCategories}
  where ${competitionCategories.competitionId} = competitions.id
) cabang_prices`;

/** The lowest price any cabang states today, 0 for a free one, NULL when none states a price. */
export const repostLowestPriceTodaySql = sql<
  number | null
>`(select min(price) from ${cabangTodayPricesSql})`;

/** True when every cabang of the repost states a price today. */
export const repostEveryCabangStatesPriceSql = sql<boolean>`(
  select count(*) > 0 and count(price) = count(*) from ${cabangTodayPricesSql}
)`;

/** True when the prices the cabang state today are all one amount. */
export const repostStatedPricesAllEqualSql = sql<boolean>`(
  select count(distinct price) <= 1 from ${cabangTodayPricesSql}
)`;

/** One value for a hosted competition and another for a repost. */
export const channelValueSql = <Value>(hosted: SQLWrapper, repost: SQLWrapper): SQL<Value> =>
  sql<Value>`case when ${competitions.channel} = 'hosted' then ${hosted} else ${repost} end`;

/** The cabang value for a competition that holds cabang, else its own column. */
export const cabangOrOwnValueSql = <Value>(own: SQLWrapper, cabang: SQLWrapper): SQL<Value> =>
  sql<Value>`case when ${competitionHasCabangSql} then ${cabang} else ${own} end`;

// A hosted competition that holds cabang is read through them, as a repost is, so the competition
// columns it no longer uses match nothing. One that holds none keeps its own condition.
export const hostedThroughCabang = (own: SQL, throughCabang: SQL): SQL =>
  or(and(not(competitionHasCabangSql), own), throughCabang)!;
