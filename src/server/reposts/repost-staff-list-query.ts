import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-staff-list-query");

import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  ilike,
  isNotNull,
  isNull,
  lte,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { RepostListStatusKey } from "@/lib/language/words/repost-list-words";
import { getDb, type Database } from "@/server/db/client";
import { containsPattern, controlCharactersAsSpaces } from "@/server/db/like-pattern";
import { competitionCategories, competitions } from "@/server/db/schema";
import type { RepostRow } from "@/server/reposts/repost-fields";

export type StaffRepostListItem = {
  id: string;
  title: string;
  status: RepostRow["status"];
  registrationEndAt: Date | null;
  takenDownAt: Date | null;
  claimedAt: Date | null;
  updatedAt: Date;
};

export type StaffRepostListRow = StaffRepostListItem & {
  repostOrigin: RepostRow["repostOrigin"];
  workerMissingFields: string[] | null;
};

export type StaffRepostListView = "all" | "awaiting_review" | "incomplete";

// Who made the repost: the Instagram worker, or a person of staff.
export type StaffRepostOrigin = "instagram" | "staff";

export type StaffRepostPageQuery = {
  view: StaffRepostListView;
  filters: {
    text: string;
    status: RepostListStatusKey | null;
    origin: StaffRepostOrigin | null;
  };
  page: number;
  pageSize: number;
  now: Date;
};

const staffRepostListConditions = and(
  eq(competitions.channel, "staff_repost"),
  isNull(competitions.deletedAt),
  // An unnamed draft belongs to a form still open, and is no draft staff kept.
  ne(competitions.title, ""),
);

const awaitingReviewConditions = and(
  staffRepostListConditions,
  eq(competitions.repostOrigin, "instagram_worker"),
  eq(competitions.status, "draft"),
  isNull(competitions.workerMissingFields),
);

const incompleteConditions = and(
  staffRepostListConditions,
  eq(competitions.repostOrigin, "instagram_worker"),
  eq(competitions.status, "draft"),
  isNotNull(competitions.workerMissingFields),
);

const viewConditions: Record<StaffRepostListView, SQL | undefined> = {
  all: staffRepostListConditions,
  awaiting_review: awaitingReviewConditions,
  incomplete: incompleteConditions,
};

// The outer reference is the literal `competitions.id`, so that it names the outer row.
const anyCabangMeets = (condition: SQL): SQL => sql`exists (
  select 1 from ${competitionCategories}
  where ${competitionCategories.competitionId} = competitions.id
    and ${condition}
)`;

const textCondition = (typed: string): SQL | undefined => {
  const text = controlCharactersAsSpaces(typed).trim();
  if (text === "") return undefined;
  const pattern = containsPattern(text);
  return or(
    ilike(competitions.title, pattern),
    anyCabangMeets(ilike(competitionCategories.title, pattern)),
    ilike(competitions.organizerDisplayName, pattern),
  );
};

// Must agree with repostListStatusOf, which names the status a row shows.
const statusCondition = (status: RepostListStatusKey, now: Date): SQL | undefined => {
  const unclaimed = isNull(competitions.claimedAt);
  const standing = and(unclaimed, isNull(competitions.takenDownAt));
  const pastDraft = and(standing, ne(competitions.status, "draft"));
  const closeAhead = or(
    isNull(competitions.registrationEndAt),
    gt(competitions.registrationEndAt, now),
  );
  const conditionsByStatus: Record<RepostListStatusKey, SQL | undefined> = {
    claimed: isNotNull(competitions.claimedAt),
    takenDown: and(unclaimed, isNotNull(competitions.takenDownAt)),
    draft: and(standing, eq(competitions.status, "draft")),
    closed: and(pastDraft, lte(competitions.registrationEndAt, now)),
    live: and(pastDraft, closeAhead),
  };
  return conditionsByStatus[status];
};

const originCondition = (origin: StaffRepostOrigin): SQL =>
  origin === "instagram"
    ? eq(competitions.repostOrigin, "instagram_worker")
    : isNull(competitions.repostOrigin);

const missingFieldsOfStored = (stored: unknown): string[] | null => {
  if (!Array.isArray(stored)) return null;
  if (!stored.every((key) => typeof key === "string")) return null;
  return stored;
};

const selectStaffRepostListRows = async (
  db: Database,
  conditions: SQL | undefined,
  page: number,
  pageSize: number,
): Promise<StaffRepostListRow[]> => {
  const rows = await db
    .select({
      id: competitions.id,
      title: competitions.title,
      status: competitions.status,
      registrationEndAt: competitions.registrationEndAt,
      takenDownAt: competitions.takenDownAt,
      claimedAt: competitions.claimedAt,
      updatedAt: competitions.updatedAt,
      repostOrigin: competitions.repostOrigin,
      workerMissingFields: competitions.workerMissingFields,
    })
    .from(competitions)
    .where(conditions)
    // The id makes the order total, so that no two rows swap between pages.
    .orderBy(
      sql`${competitions.status} = 'draft' DESC`,
      desc(competitions.updatedAt),
      asc(competitions.id),
    )
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return rows.map((row) => ({
    ...row,
    workerMissingFields: missingFieldsOfStored(row.workerMissingFields),
  }));
};

const countRepostsWhere = async (db: Database, conditions: SQL | undefined): Promise<number> => {
  const [row] = await db.select({ total: count() }).from(competitions).where(conditions);
  return row?.total ?? 0;
};

/**
 * One page of a view of the staff reposts of the house workspace under the filters, drafts first and
 * the newest change first, with the total of all rows that match.
 */
export const listStaffRepostPage = async (
  { view, filters, page, pageSize, now }: StaffRepostPageQuery,
  db: Database = getDb(),
): Promise<{ rows: StaffRepostListRow[]; total: number }> => {
  const conditions = and(
    viewConditions[view],
    textCondition(filters.text),
    filters.status === null ? undefined : statusCondition(filters.status, now),
    filters.origin === null ? undefined : originCondition(filters.origin),
  );
  const rows = await selectStaffRepostListRows(db, conditions, page, pageSize);
  const total = await countRepostsWhere(db, conditions);
  return { rows, total };
};

/** How many drafts the view awaiting_review holds without filters. */
export const countStaffRepostsAwaitingReview = (db: Database = getDb()): Promise<number> =>
  countRepostsWhere(db, awaitingReviewConditions);

/** How many drafts the view incomplete holds without filters. */
export const countStaffRepostsIncomplete = (db: Database = getDb()): Promise<number> =>
  countRepostsWhere(db, incompleteConditions);
