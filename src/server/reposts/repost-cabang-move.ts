import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-cabang-move");

import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { pgErrorCode } from "@/server/db/pg-error-code";
import { competitions } from "@/server/db/schema";
import { viewRepostCabang } from "@/server/reposts/repost-cabang-view";
import {
  loadRepostCategories,
  replaceRepostCategories,
} from "@/server/reposts/repost-category-store";
import { mirrorColumnsOfFirstCabang } from "@/server/reposts/repost-fields";

// A repost in any status, also a deleted or taken down one, whose values still stand on its row.
const IS_UNMOVED_REPOST = and(
  ne(competitions.channel, "hosted"),
  isNull(competitions.cabangFieldsMovedAt),
);

export type UnmovedRepost = { id: string; cabangCount: number; hidesDescription: boolean };

// The subqueries name competitions.<column> literally, because both tables hold a description. A
// text is blank as the checks of the database read it. A draft without a cabang gets one that takes
// the general description, so that description is not hidden.
export const loadUnmovedReposts = (db: Pick<Database, "select">): Promise<UnmovedRepost[]> =>
  db
    .select({
      id: competitions.id,
      cabangCount: sql<number>`(
        select count(*) from competition_categories
        where competition_id = competitions.id
      )::int`,
      hidesDescription: sql<boolean>`(
        competitions.description ~ '[^[:space:]]'
        and not exists (
          select 1 from competition_categories
          where competition_id = competitions.id
            and coalesce(competition_categories.description, '') !~ '[^[:space:]]'
        )
        and not (
          competitions.status = 'draft'
          and not exists (
            select 1 from competition_categories where competition_id = competitions.id
          )
        )
      )`,
    })
    .from(competitions)
    .where(IS_UNMOVED_REPOST)
    .orderBy(asc(competitions.id));

export type UnmovedCounts = { reposts: number; cabang: number; hiddenDescriptions: number };

export const unmovedCountsOf = (reposts: readonly UnmovedRepost[]): UnmovedCounts => ({
  reposts: reposts.length,
  cabang: reposts.reduce((sum, repost) => sum + repost.cabangCount, 0),
  hiddenDescriptions: reposts.filter((repost) => repost.hidesDescription).length,
});

/**
 * Gives the cabang of one repost the values its row holds for them, and marks the repost as moved.
 * A hosted competition and a repost that is moved already are skipped.
 */
export const moveRepostCabangFields = (
  db: Database,
  competitionId: string,
): Promise<"moved" | "skipped"> =>
  // The default isolation, because the deferred check of the cabang refuses a higher one.
  db.transaction(async (tx) => {
    // A save of this repost holds the row lock until it commits. The wait for it ends with the
    // conditions asked again on the row as it then stands, so a repost saved meanwhile is skipped.
    const [repost] = await tx
      .select()
      .from(competitions)
      .where(and(eq(competitions.id, competitionId), IS_UNMOVED_REPOST))
      .for("update");
    if (!repost) return "skipped";

    const storedCabang = await loadRepostCategories(tx, competitionId);
    const cabang = viewRepostCabang(repost, storedCabang);
    const [first] = cabang;
    // Nobody edited the repost, so neither update of its row names updatedAt.
    if (!first) {
      await tx
        .update(competitions)
        .set({ cabangFieldsMovedAt: new Date() })
        .where(eq(competitions.id, competitionId));
      return "moved";
    }

    await replaceRepostCategories(tx, competitionId, cabang);
    const mirror = mirrorColumnsOfFirstCabang(first, new Date());
    await tx.update(competitions).set(mirror).where(eq(competitions.id, competitionId));
    return "moved";
  });

export type MoveReport = {
  moved: number;
  skipped: number;
  failed: { id: string; code: string | null }[];
};

export class UnmovedCountsChangedError extends Error {
  constructor({ reposts, cabang }: UnmovedCounts) {
    super(
      `The counts changed: ${reposts} reposts and ${cabang} cabang now. Nothing was moved. Run the list again.`,
    );
  }
}

/**
 * Moves every unmoved repost, each in a transaction of its own, when the counts of now are the
 * expected ones. A repost that cannot be moved is reported and the next one goes on.
 */
export const moveUnmovedReposts = async (
  db: Database,
  expected: { reposts: number; cabang: number },
): Promise<MoveReport> => {
  const reposts = await loadUnmovedReposts(db);
  const counts = unmovedCountsOf(reposts);
  if (counts.reposts !== expected.reposts || counts.cabang !== expected.cabang) {
    throw new UnmovedCountsChangedError(counts);
  }

  const report: MoveReport = { moved: 0, skipped: 0, failed: [] };
  for (const { id } of reposts) {
    try {
      const outcome = await moveRepostCabangFields(db, id);
      report[outcome] += 1;
    } catch (error) {
      report.failed.push({ id, code: pgErrorCode(error) ?? null });
    }
  }
  return report;
};
