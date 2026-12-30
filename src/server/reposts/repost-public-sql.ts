import { max, min, sql, type AnyColumn, type SQL, type SQLWrapper } from "drizzle-orm";
import type { CabangPhaseDates } from "@/lib/competitions/competition-phase";
import {
  competitionCategories,
  competitionCategoryFeeWaves,
  competitionCategoryTopics,
  competitionImages,
  competitionPrizes,
  competitionRounds,
  competitions,
  type CompetitionLocation,
  type CompetitionMode,
  type CompetitionTopic,
} from "@/server/db/schema";
import type { RepostCategoryInput, RepostPrizeRow } from "@/server/reposts/repost-category-fields";
import { END_OF_DAY_WIB } from "@/server/reposts/repost-wib";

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

/** The titles of every cabang in position order, empty when the competition holds none. */
export const cabangTitlesInOrderSql = sql<string[]>`coalesce((
  select array_agg(${competitionCategories.title} order by ${competitionCategories.position})
  from ${competitionCategories}
  where ${competitionCategories.competitionId} = competitions.id
), '{}'::text[])`;

/** The storage key of the card image, the image at position 0. */
export const coverImageKeySql = sql<string | null>`(
  select ${competitionImages.r2Key}
  from ${competitionImages}
  where ${competitionImages.competitionId} = competitions.id
    and ${competitionImages.position} = 0
)`;

/** The calendar date in WIB, which is UTC plus 7 hours all year. */
export const todayWibDateSql = sql`((now() at time zone 'UTC') + interval '7 hours')::date`;

/** The calendar date in WIB of an instant. The instant goes in as text, because a Date in a raw SQL template has no column type to be encoded by. */
export const wibDateOfInstantSql = (instant: Date): SQL =>
  sql`((${instant.toISOString()}::timestamptz at time zone 'UTC') + interval '7 hours')::date`;

/**
 * The position of the fee wave a cabang charges on a WIB date: a wave is in force while the date is
 * on or before its end date, and the one with the earliest such end date wins, else the last wave,
 * which holds until the cabang's close whatever end date it was stored with. NULL when the cabang
 * holds no wave.
 */
export const waveInForcePositionSql = (categoryId: AnyColumn, wibDate: SQL): SQL<number | null> =>
  sql<number | null>`(
  select ${competitionCategoryFeeWaves.position}
  from ${competitionCategoryFeeWaves}
  where ${competitionCategoryFeeWaves.categoryId} = ${categoryId}
    and (${competitionCategoryFeeWaves.endsOn} is null
      or ${competitionCategoryFeeWaves.endsOn} >= ${wibDate}
      or ${competitionCategoryFeeWaves.position} = (
        select max(last_wave.position)
        from ${competitionCategoryFeeWaves} as last_wave
        where last_wave.category_id = ${categoryId}
      ))
  order by ${competitionCategoryFeeWaves.endsOn} asc nulls last
  limit 1
)`;

/**
 * The position of the fee wave a hosted cabang charges today: the one with the earliest end date
 * that is not before today, else the last one, else NULL.
 */
export const hostedTodayWavePositionSql = (categoryId: AnyColumn): SQL<number | null> =>
  waveInForcePositionSql(categoryId, todayWibDateSql);

type PricedCabangColumns = { id: AnyColumn; feeState: AnyColumn };

/**
 * What a hosted cabang charges today in whole rupiah: 0 when it is free, the amount of today's wave
 * when the fee is stated, NULL otherwise. The last wave holds until the close, so a stated fee with
 * a wave always has a current price.
 */
export const hostedTodayPriceSql = (category: PricedCabangColumns): SQL<number | null> =>
  sql<number | null>`(
  case
    when ${category.feeState} = 'free' then 0
    when ${category.feeState} = 'stated' then (
      select ${competitionCategoryFeeWaves.amount}
      from ${competitionCategoryFeeWaves}
      where ${competitionCategoryFeeWaves.categoryId} = ${category.id}
        and ${competitionCategoryFeeWaves.position} = ${hostedTodayWavePositionSql(category.id)}
    )
  end
)`;

/**
 * For a query over competition_category_fee_waves: true for a price row of a repost cabang that is
 * in force on a WIB date, which can be true for several. While a dated row still runs, every named
 * row that runs is in force, and of the rows without a name the one that ends first. Rows without a
 * last day are in force only when no dated row runs. When none of that holds, the rows with the
 * latest last day stay in force until the close.
 */
export const repostWaveInForceSql = (
  categoryId: AnyColumn,
  wibDate: SQL,
): SQL<boolean> => sql<boolean>`coalesce(case
  when exists (
    select 1 from ${competitionCategoryFeeWaves} as running_wave
    where running_wave.category_id = ${categoryId} and running_wave.ends_on >= ${wibDate}
  ) then ${competitionCategoryFeeWaves.endsOn} >= ${wibDate} and (
    ${competitionCategoryFeeWaves.name} is not null
    or ${competitionCategoryFeeWaves.endsOn} = (
      select min(unnamed_wave.ends_on) from ${competitionCategoryFeeWaves} as unnamed_wave
      where unnamed_wave.category_id = ${categoryId}
        and unnamed_wave.name is null
        and unnamed_wave.ends_on >= ${wibDate}
    )
  )
  when exists (
    select 1 from ${competitionCategoryFeeWaves} as undated_wave
    where undated_wave.category_id = ${categoryId} and undated_wave.ends_on is null
  ) then ${competitionCategoryFeeWaves.endsOn} is null
  else ${competitionCategoryFeeWaves.endsOn} = (
    select max(dated_wave.ends_on) from ${competitionCategoryFeeWaves} as dated_wave
    where dated_wave.category_id = ${categoryId}
  )
end, false)`;

/**
 * The lowest or highest amount in force today in a repost cabang: 0 when it is free, NULL when it
 * states none.
 */
export const repostTodayAmountSql = (
  category: PricedCabangColumns,
  lowestOrHighest: typeof min | typeof max,
): SQL<number | null> => sql<number | null>`(
  case
    when ${category.feeState} = 'free' then 0
    when ${category.feeState} = 'stated' then (
      select ${lowestOrHighest(competitionCategoryFeeWaves.amount)}
      from ${competitionCategoryFeeWaves}
      where ${competitionCategoryFeeWaves.categoryId} = ${category.id}
        and ${repostWaveInForceSql(category.id, todayWibDateSql)}
    )
  end
)`;

/** One value for a hosted competition and another for a repost. */
export const channelValueSql = <Value>(hosted: SQLWrapper, repost: SQLWrapper): SQL<Value> =>
  sql<Value>`case when ${competitions.channel} = 'hosted' then ${hosted} else ${repost} end`;

// The channel whose price rule a cabang is read by. A hosted cabang has one price in force, a repost
// cabang can have several.
export type PriceChannel = "hosted" | "repost";

/** The price of today of a cabang by channel, the lowest of its prices in force. */
export const TODAY_PRICE_SQL_BY_CHANNEL: Record<PriceChannel, typeof hostedTodayPriceSql> = {
  hosted: hostedTodayPriceSql,
  repost: (category) => repostTodayAmountSql(category, min),
};

/** TODAY_PRICE_SQL_BY_CHANNEL for a query that can read the outer competitions row. */
export const cabangTodayPriceSql = (category: PricedCabangColumns): SQL<number | null> =>
  channelValueSql<number | null>(
    TODAY_PRICE_SQL_BY_CHANNEL.hosted(category),
    TODAY_PRICE_SQL_BY_CHANNEL.repost(category),
  );

/**
 * For a query that can read the outer competitions row: true when a price of today of the cabang
 * meets the condition. A hosted cabang has one, and every row in force of a repost cabang counts.
 */
export const cabangAnyPriceTodayMeetsSql = (
  category: PricedCabangColumns,
  priceMeets: (price: SQLWrapper) => SQL,
): SQL<boolean> =>
  channelValueSql<boolean>(
    priceMeets(TODAY_PRICE_SQL_BY_CHANNEL.hosted(category)),
    sql`exists (
      select 1
      from ${competitionCategoryFeeWaves}
      where ${competitionCategoryFeeWaves.categoryId} = ${category.id}
        and ${repostWaveInForceSql(category.id, todayWibDateSql)}
        and ${priceMeets(competitionCategoryFeeWaves.amount)}
    )`,
  );

// A hosted cabang has one price in force, so its highest is its price of today.
const cabangHighestPriceTodaySql = (category: PricedCabangColumns): SQL<number | null> =>
  channelValueSql<number | null>(
    hostedTodayPriceSql(category),
    repostTodayAmountSql(category, max),
  );

/**
 * For a subquery over competition_categories: true for a cabang whose price counts, which is a
 * cabang that is not cancelled, and every cabang once all of them are cancelled.
 */
export const cabangCountsForPriceSql = sql<boolean>`(
  ${competitionCategories.cancelledAt} is null
  or not exists (
    select 1 from ${competitionCategories} as open_cabang
    where open_cabang.competition_id = competitions.id
      and open_cabang.cancelled_at is null
  )
)`;

const PRICED_CABANG_COLUMNS: PricedCabangColumns = {
  id: competitionCategories.id,
  feeState: competitionCategories.feeState,
};

// One row per cabang whose price counts, holding the lowest and highest it charges today, both NULL
// for a cabang that states no price.
const cabangTodayPricesSql = sql`(
  select
    ${cabangTodayPriceSql(PRICED_CABANG_COLUMNS)} as price,
    ${cabangHighestPriceTodaySql(PRICED_CABANG_COLUMNS)} as highest_price
  from ${competitionCategories}
  where ${competitionCategories.competitionId} = competitions.id
    and ${cabangCountsForPriceSql}
) cabang_prices`;

/** The lowest price any cabang states today, 0 for a free one, NULL when none states a price. */
export const repostLowestPriceTodaySql = sql<
  number | null
>`(select min(price) from ${cabangTodayPricesSql})`;

/** True when every cabang whose price counts states a price today. */
export const repostEveryCabangStatesPriceSql = sql<boolean>`(
  select count(*) > 0 and count(price) = count(*) from ${cabangTodayPricesSql}
)`;

/** True when every price in force today that counts is one amount. */
export const repostStatedPricesAllEqualSql = sql<boolean>`(
  select coalesce(
    count(distinct price) <= 1 and bool_and(highest_price is not distinct from price),
    true
  )
  from ${cabangTodayPricesSql}
)`;

/** True while the link, the dates, the place and the general description of a repost stand on its row. A hosted competition always answers true. */
export const valuesStandOnRepostRowSql = sql<boolean>`competitions.cabang_fields_moved_at is null`;

/** For a subquery over competition_categories: the registration opening of one cabang. */
export const cabangRegistrationStartSql = sql<Date | null>`case
  when ${valuesStandOnRepostRowSql} then competitions.registration_start_at
  else ${competitionCategories.registrationStartAt}
end`;

const earliestOfCabangSql = (column: AnyColumn): SQL => sql`(
  select min(${column})
  from ${competitionCategories}
  where ${competitionCategories.competitionId} = competitions.id
)`;

const latestOfCabangSql = (column: AnyColumn): SQL => sql`(
  select max(${column})
  from ${competitionCategories}
  where ${competitionCategories.competitionId} = competitions.id
)`;

/** The registration opening a public read gives: the earliest over the cabang once they hold their own. */
export const publicRegistrationStartSql: SQL<Date | null> = sql`case
  when ${valuesStandOnRepostRowSql} then competitions.registration_start_at
  else ${earliestOfCabangSql(competitionCategories.registrationStartAt)}
end`.mapWith(competitions.registrationStartAt);

/** The event start a public read gives: the earliest over the cabang once they hold their own. */
export const publicEventStartSql: SQL<Date | null> = sql`case
  when ${valuesStandOnRepostRowSql} then competitions.event_start_at
  else ${earliestOfCabangSql(competitionCategories.eventStartAt)}
end`.mapWith(competitions.eventStartAt);

/** The event end a public read gives: the latest over the cabang once they hold their own. */
export const publicEventEndSql: SQL<Date | null> = sql`case
  when ${valuesStandOnRepostRowSql} then competitions.event_end_at
  else ${latestOfCabangSql(competitionCategories.eventEndAt)}
end`.mapWith(competitions.eventEndAt);

// While the values stand on a repost row, its awarding date stands in for a result date it lacks.
const repostRowResultDateSql = sql`coalesce(competitions.result_announcement_at, competitions.awarding_at)`;

/** The result date a public read gives: the latest over the cabang once they hold their own. */
export const publicResultAnnouncementSql: SQL<Date | null> = sql`case
  when competitions.channel = 'hosted' then competitions.result_announcement_at
  when ${valuesStandOnRepostRowSql} then ${repostRowResultDateSql}
  else ${latestOfCabangSql(competitionCategories.resultAnnouncementAt)}
end`.mapWith(competitions.resultAnnouncementAt);

/**
 * The result date a listing gives, NULL on a repost: its result date waits behind sign in, and it can
 * be its last known day.
 */
export const listingResultAnnouncementSql: SQL<Date | null> = sql`case
  when competitions.channel = 'hosted' then competitions.result_announcement_at
end`.mapWith(competitions.resultAnnouncementAt);

// The place every cabang states, NULL when one states none or they differ.
const cabangSharedLocationSql = sql`(
  select case
    when count(*) = count(${competitionCategories.location})
      and count(distinct ${competitionCategories.location}) = 1
    then (array_agg(${competitionCategories.location}))[1]
  end
  from ${competitionCategories}
  where ${competitionCategories.competitionId} = competitions.id
)`;

// The place every cabang holds, else NULL. An online cabang holds none, and one with no known format
// may hold one.
const cabangSharedCitySql = sql`(
  select case
    when count(*) = count(${competitionCategories.locationCity})
      and count(distinct ${competitionCategories.locationCity}) = 1
    then min(${competitionCategories.locationCity})
  end
  from ${competitionCategories}
  where ${competitionCategories.competitionId} = competitions.id
)`;

/** The place a public read gives: the one every cabang states once they hold their own. */
export const publicLocationSql = sql<CompetitionLocation | null>`case
  when ${valuesStandOnRepostRowSql} then competitions.location
  else ${cabangSharedLocationSql}
end`;

/** The city a public read gives. A repost gives none while it is online or its cabang differ. */
export const publicLocationCitySql = sql<string | null>`case
  when competitions.channel = 'hosted' then competitions.location_city
  when ${valuesStandOnRepostRowSql} then
    case when competitions.location is distinct from 'online' then competitions.location_city end
  else ${cabangSharedCitySql}
end`;

// A word that may spell a number, a link or an account name: one with a character that is neither a
// letter, a sentence mark, a slash nor a square bracket, with a dot or a colon between two letters
// or before a slash, or with a square bracket that has a letter on both sides of it. A closing
// square bracket stands first in a set, where the pattern reads it as a character.
const UNSEARCHABLE_WORD_PATTERN = [
  "[^][[:alpha:]/.,;:!?()\"'&%+*\u2013\u2014\u2018\u2019\u201C\u201D\u2026-]",
  "[[:alpha:]][.:][[:alpha:]]",
  "[.:].*/",
  "[[:alpha:]].*[][].*[[:alpha:]]",
].join("|");

/**
 * A repost description as a search may read it: its words in order with single spaces, without any
 * that a visitor could piece a way to reach the organiser from. Empty when no word is left. The
 * Unicode collation makes a letter a Unicode letter, because the database's own one counts the
 * digits of other scripts as letters.
 */
export const searchableDescriptionSql = (description: AnyColumn): SQL<string> => sql<string>`(
  select coalesce(string_agg(search_words.word, ' ' order by search_words.place), '')
  from regexp_split_to_table(${description}, '[[:space:]]+')
    with ordinality as search_words(word, place)
  where search_words.word <> ''
    and search_words.word collate "und-x-icu" !~ ${UNSEARCHABLE_WORD_PATTERN}::text
)`;

// The searchable cabang descriptions of the outer repost, in position order, one per line.
const cabangDescriptionLinesSql = sql`(
  select string_agg(nullif(${searchableDescriptionSql(competitionCategories.description)}, ''), chr(10) order by ${competitionCategories.position})
  from ${competitionCategories}
  where ${competitionCategories.competitionId} = competitions.id
)`;

/** The text a search reads as the description of a competition, empty when there is none. */
export const publicSearchDescriptionSql = sql<string>`case
  when competitions.channel = 'hosted' then competitions.description
  when ${valuesStandOnRepostRowSql} then concat_ws(
    chr(10),
    nullif(${searchableDescriptionSql(competitions.description)}, ''),
    ${cabangDescriptionLinesSql}
  )
  else concat_ws(chr(10), ${cabangDescriptionLinesSql})
end`;

// The last day of each stage of the outer repost, or its first day when it has no last one.
const latestStageDaySql = sql`(
  select max(coalesce(${competitionRounds.endsAt}, ${competitionRounds.startsAt}))
  from ${competitionRounds}
  where ${competitionRounds.competitionId} = competitions.id
)`;

// One instant for the whole repost: the end of the WIB day of its latest result date, stage day,
// event day or submission deadline. A submission deadline alone gives none.
const repostLastKnownDaySql = (latest: { resultDate: SQL; eventDay: SQL }): SQL => sql`(
  select case when dated.latest is not null then
    (
      ((greatest(dated.latest, ${latestOfCabangSql(competitionCategories.submissionDeadlineAt)})
        at time zone 'UTC') + interval '7 hours')::date
      + ${END_OF_DAY_WIB}::time - interval '7 hours'
    ) at time zone 'UTC'
  end
  from (
    select greatest(${latest.resultDate}, ${latestStageDaySql}, ${latest.eventDay}) as latest
  ) as dated
)`;

// The last known day while the dates stand on the repost row, and once the cabang hold their own.
const rowLastKnownDaySql = repostLastKnownDaySql({
  resultDate: repostRowResultDateSql,
  eventDay: sql`coalesce(competitions.event_end_at, competitions.event_start_at)`,
});

const cabangLastKnownDaySql = repostLastKnownDaySql({
  resultDate: latestOfCabangSql(competitionCategories.resultAnnouncementAt),
  eventDay: sql`(
    select max(coalesce(${competitionCategories.eventEndAt}, ${competitionCategories.eventStartAt}))
    from ${competitionCategories}
    where ${competitionCategories.competitionId} = competitions.id
  )`,
});

/** The end of the last known day of a repost, NULL on a hosted competition and when none is known. */
export const repostLastKnownDayColumnSql: SQL<Date | null> = sql`case
  when competitions.channel = 'hosted' then null
  when ${valuesStandOnRepostRowSql} then ${rowLastKnownDaySql}
  else ${cabangLastKnownDaySql}
end`.mapWith(competitions.resultAnnouncementAt);

// One entry per cabang of the outer repost in position order. The close is always the cabang's own.
// The last known day is one for the whole repost, so it is worked out once, and each entry is told
// only whether that day is over and lies after its close.
const cabangDateEntriesSql = (sources: {
  registrationStartAt: SQLWrapper;
  lastKnownDayAt: SQL;
}): SQL => sql`(
  with last_known_day as materialized (select ${sources.lastKnownDayAt} as day_end)
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'registrationStartAt', ${sources.registrationStartAt},
        'registrationEndAt', ${competitionCategories.registrationEndAt},
        'isAfterLastKnownDay', coalesce(
          last_known_day.day_end < now() and (
            ${competitionCategories.registrationEndAt} is null
            or last_known_day.day_end > ${competitionCategories.registrationEndAt}
          ),
          false
        )
      )
      order by ${competitionCategories.position}
    ),
    '[]'::jsonb
  )
  from ${competitionCategories}
  cross join last_known_day
  where ${competitionCategories.competitionId} = competitions.id
)`;

/** The dates each cabang of a repost derives its phase from, NULL on a hosted competition. */
export const cabangPhaseDatesSql = sql<CabangPhaseDates[] | null>`case
  when competitions.channel = 'hosted' then null
  when ${valuesStandOnRepostRowSql} then ${cabangDateEntriesSql({
    registrationStartAt: sql`competitions.registration_start_at`,
    lastKnownDayAt: rowLastKnownDaySql,
  })}
  else ${cabangDateEntriesSql({
    registrationStartAt: competitionCategories.registrationStartAt,
    lastKnownDayAt: cabangLastKnownDaySql,
  })}
end`;

/** The first three prize rows of the first cabang that has any, NULL when the cabang hold no rows. */
export const cardPrizeRowsSql = sql<RepostPrizeRow[] | null>`case
  when competitions.channel = 'hosted' or ${valuesStandOnRepostRowSql} then null
  else (
    select jsonb_agg(
      jsonb_build_object(
        'title', first_rows.title,
        'description', coalesce(first_rows.description, '')
      )
      order by first_rows.sort_order
    )
    from (
      select ${competitionPrizes.title}, ${competitionPrizes.description}, ${competitionPrizes.sortOrder}
      from ${competitionPrizes}
      where ${competitionPrizes.categoryId} = (
        select ${competitionCategories.id}
        from ${competitionCategories}
        where ${competitionCategories.competitionId} = competitions.id
          and exists (
            select 1 from ${competitionPrizes}
            where ${competitionPrizes.categoryId} = ${competitionCategories.id}
          )
        order by ${competitionCategories.position}
        limit 1
      )
      order by ${competitionPrizes.sortOrder}
      limit 3
    ) first_rows
  )
end`;

export type CardPrizeAmounts = Pick<RepostCategoryInput, "prizeFirstAmount" | "prizeTotalAmount">;

/** The amounts of the first cabang that states either, while a repost's cabang hold amounts and no rows. */
export const cardPrizeAmountsSql = sql<CardPrizeAmounts | null>`case
  when competitions.channel = 'hosted' then null
  when ${valuesStandOnRepostRowSql} then (
    select jsonb_build_object(
      'prizeFirstAmount', ${competitionCategories.prizeFirstAmount},
      'prizeTotalAmount', ${competitionCategories.prizeTotalAmount}
    )
    from ${competitionCategories}
    where ${competitionCategories.competitionId} = competitions.id
      and (${competitionCategories.prizeFirstAmount} is not null
        or ${competitionCategories.prizeTotalAmount} is not null)
    order by ${competitionCategories.position}
    limit 1
  )
end`;
