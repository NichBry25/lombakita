import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/repeated-draft");

import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { PUBLIC_COMPETITION_COLUMNS } from "@/server/competitions/competition-access";
import type { Database } from "@/server/db/client";
import { competitions } from "@/server/db/schema";

/**
 * Holds every other draft creation of this user until the transaction of tx ends, so that two calls
 * at once cannot both find no earlier draft. Transaction-scoped for the pooling reason given at
 * acquireOwnerCapLock.
 */
export const lockDraftCreationOf = async (tx: Database, userId: string): Promise<void> => {
  const lockKey = `competition_draft_creation:${userId}`;
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
};

/**
 * The newest hosted draft of this user in this institution with this title, made in the last 10
 * minutes by the clock of the database. A deleted one does not count.
 */
export const findRepeatedDraft = async (
  tx: Database,
  { userId, institutionId, title }: { userId: string; institutionId: string; title: string },
) => {
  const [draft] = await tx
    .select(PUBLIC_COMPETITION_COLUMNS)
    .from(competitions)
    .where(
      and(
        eq(competitions.createdByUserId, userId),
        eq(competitions.institutionId, institutionId),
        eq(competitions.title, title),
        eq(competitions.status, "draft"),
        eq(competitions.channel, "hosted"),
        isNull(competitions.deletedAt),
        gt(competitions.createdAt, sql`now() - interval '10 minutes'`),
      ),
    )
    .orderBy(desc(competitions.createdAt))
    .limit(1);
  return draft ?? null;
};
