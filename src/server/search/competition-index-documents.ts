import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/search/competition-index-documents");

import { and, eq, isNull, sql } from "drizzle-orm";
import { competitions, competitionTopics, institutions } from "@/server/db/schema";
import type { CompetitionIndexDocument } from "@/server/search/competition-index";
import {
  channelValueSql,
  repostOrganizerLineSql,
  repostSharedModeSql,
  repostTopicTokensSql,
} from "@/server/reposts/repost-public-sql";

/**
 * How a competition row becomes an index document, in one place.
 *
 * The publish/edit sync job writes documents one at a time; a full rebuild writes them in bulk.
 * Those are different queries and stay different, but the COLUMN SET and the ROW-TO-DOCUMENT
 * MAPPING are one piece of knowledge, and they were written out three times. A rebuild whose
 * mapping has drifted from the sync job's produces an index that disagrees with itself depending
 * on which path last touched a row — invisible in both, because each is individually correct.
 */

// The topic tokens of the competition in position order, empty when it has none. The outer
// reference must be the literal `competitions.id`, as in competition-public-service.ts.
const competitionTopicTokensSql = sql<string[]>`coalesce((
  select array_agg(${competitionTopics.topic}::text order by ${competitionTopics.position})
  from ${competitionTopics}
  where ${competitionTopics.competitionId} = competitions.id
), '{}'::text[])`;

/**
 * The columns every index document is built from.
 */
export const COMPETITION_INDEX_COLUMNS = {
  id: competitions.id,
  title: competitions.title,
  slug: competitions.slug,
  // A repost takes these three from its cabang and from the organiser it names.
  topics: channelValueSql<string[]>(competitionTopicTokensSql, repostTopicTokensSql),
  mode: channelValueSql<string | null>(competitions.mode, repostSharedModeSql),
  registrationEndAt: competitions.registrationEndAt,
  createdAt: competitions.createdAt,
  isFeatured: competitions.isFeatured,
  featuredOrder: competitions.featuredOrder,
  institutionSlug: institutions.slug,
  institutionDisplayName: channelValueSql<string>(institutions.displayName, repostOrganizerLineSql),
} as const;

export type CompetitionIndexRow = {
  id: string;
  title: string;
  slug: string;
  topics: string[];
  mode: string | null;
  registrationEndAt: Date | null;
  createdAt: Date;
  isFeatured: boolean;
  featuredOrder: number | null;
  institutionSlug: string;
  institutionDisplayName: string;
};

/**
 * Which competitions belong in the index: published, not soft-deleted, not taken down, not frozen
 * and not waiting for the date check.
 *
 * Shared so a rebuild cannot index a population the sync job would not have written. A rebuild that
 * included drafts would publish them to every search result at once. A frozen or waiting
 * competition is off the public list, so the sync job deletes its document through this filter. A
 * taken-down repost stays a published row, so the takedown is its own term.
 */
export const publishedCompetitionsFilter = () =>
  and(
    eq(competitions.status, "published"),
    isNull(competitions.deletedAt),
    isNull(competitions.takenDownAt),
    isNull(competitions.frozenAt),
    isNull(competitions.dateCheckRequiredAt),
  );

/**
 * `deadline` is UNIX epoch SECONDS because Meilisearch range filters are numeric; a null
 * `registrationEndAt` means the competition never closes, which is not the same as a zero.
 */
export const toCompetitionIndexDocument = (row: CompetitionIndexRow): CompetitionIndexDocument => ({
  id: row.id,
  title: row.title,
  slug: row.slug,
  topics: row.topics,
  mode: row.mode ?? null,
  deadline: row.registrationEndAt ? Math.floor(row.registrationEndAt.getTime() / 1000) : null,
  createdAt: row.createdAt.toISOString(),
  isFeatured: row.isFeatured,
  featuredOrder: row.featuredOrder ?? null,
  institutionSlug: row.institutionSlug,
  institutionName: row.institutionDisplayName,
  status: "published",
});
