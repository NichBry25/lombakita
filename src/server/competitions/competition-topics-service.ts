import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/competition-topics-service");

import { asc, eq, sql } from "drizzle-orm";
import { logger } from "@/lib/logger";
import { getDb, type Database } from "@/server/db/client";
import { competitionTopics, type CompetitionTopic } from "@/server/db/schema";
import { enqueueCompetitionSearchSync } from "@/server/async/enqueue";
import { finishAfterResponse } from "@/server/async/finish-after-response";
import { assertNoPendingHostCheck } from "@/server/host-trust/host-check-drafts";
import {
  assertCompetitionAccess,
  assertCompetitionIsHosted,
  assertCompetitionNotFrozenForOrganizer,
  assertPublicFieldsUnchangedByRemovedHost,
  assertPublishedHostedHasContact,
  competitionNotHostedError,
  type CompetitionRow,
} from "@/server/competitions/competition-access";
import {
  CompetitionTopicsInputError,
  parseCompetitionTopicsInput,
} from "@/server/competitions/competition-topics-core";

// The write of a topic list, shared by the create path (which runs it inside the competition's own
// transaction) and the topics endpoint. The position of a row is its index in the list.
export const insertCompetitionTopics = async (
  tx: Pick<Database, "insert">,
  competitionId: string,
  topics: readonly CompetitionTopic[],
): Promise<void> => {
  if (topics.length === 0) return;
  await tx
    .insert(competitionTopics)
    .values(topics.map((topic, position) => ({ competitionId, topic, position })));
};

export const selectTopicsByCompetition = async (
  competitionId: string,
  db: Database,
): Promise<CompetitionTopic[]> => {
  const rows = await db
    .select({ topic: competitionTopics.topic })
    .from(competitionTopics)
    .where(eq(competitionTopics.competitionId, competitionId))
    .orderBy(asc(competitionTopics.position));
  return rows.map((row) => row.topic);
};

export const countCompetitionTopics = async (
  competitionId: string,
  db: Database,
): Promise<number> => {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(competitionTopics)
    .where(eq(competitionTopics.competitionId, competitionId));
  return row?.count ?? 0;
};

// The topics are public listing text on a live competition, so a host whose trust staff removed
// keeps them as they are there. A save that resends the stored list in the stored order goes through.
const assertTopicsUnchangedByRemovedHost = async (
  actorUserId: string,
  competition: CompetitionRow,
  topics: CompetitionTopic[],
  db: Database,
): Promise<void> => {
  if (competition.status !== "published") return;
  const storedTopics = await selectTopicsByCompetition(competition.id, db);
  const storedKey = JSON.stringify(storedTopics);
  const nextKey = JSON.stringify(topics);
  const changedFields = storedKey === nextKey ? [] : ["topics"];
  await assertPublicFieldsUnchangedByRemovedHost(actorUserId, changedFields, db);
};

const topicsFieldOf = (payload: unknown): unknown => {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return undefined;
  return (payload as { topics?: unknown }).topics;
};

export const getCompetitionTopicsForEditor = async (
  actorUserId: string,
  competitionId: string,
  db: Database = getDb(),
): Promise<CompetitionTopic[]> => {
  const { competition } = await assertCompetitionAccess(actorUserId, competitionId, "member", db);
  return selectTopicsByCompetition(competition.id, db);
};

const assertPublishedCompetitionKeepsATopic = (
  competition: CompetitionRow,
  topics: CompetitionTopic[],
): void => {
  if (competition.status !== "published") return;
  if (topics.length > 0) return;
  throw new CompetitionTopicsInputError(
    "competition_topics_required",
    "Pilih minimal satu topik.",
    400,
    { fields: ["topics"] },
  );
};

// Full replacement of a competition's topic list, in the given order. A draft may hold an empty
// list, a published competition may not.
export const setCompetitionTopicsForEditor = async (
  actorUserId: string,
  competitionId: string,
  payload: unknown,
  db: Database = getDb(),
): Promise<CompetitionTopic[]> => {
  const { competition } = await assertCompetitionAccess(actorUserId, competitionId, "member", db);
  assertCompetitionIsHosted(competition, competitionNotHostedError);
  assertCompetitionNotFrozenForOrganizer(competition);
  const topics = parseCompetitionTopicsInput(topicsFieldOf(payload));
  assertPublishedCompetitionKeepsATopic(competition, topics);
  await assertTopicsUnchangedByRemovedHost(actorUserId, competition, topics, db);

  await db.transaction(async (tx) => {
    await assertNoPendingHostCheck(tx, competition.id);
    await assertPublishedHostedHasContact(tx, competition);
    await tx.delete(competitionTopics).where(eq(competitionTopics.competitionId, competition.id));
    await insertCompetitionTopics(tx, competition.id, topics);
  });

  if (competition.status === "published") {
    finishAfterResponse(
      enqueueCompetitionSearchSync({ competitionId: competition.id, action: "upsert" }).catch(
        (error) => {
          logger.error("competition.search-sync.enqueue-failed", {
            competitionId: competition.id,
            action: "upsert",
            error: error instanceof Error ? error.message : String(error),
          });
        },
      ),
    );
  }

  return selectTopicsByCompetition(competition.id, db);
};
