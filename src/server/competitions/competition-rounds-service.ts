import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/competition-rounds-service");

import { and, asc, eq, isNull, min } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import { competitionCategories, competitionRounds } from "@/server/db/schema";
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
  readSeenEditedAt,
  saveUnlessColleagueChangedPart,
  type CompetitionPartSave,
} from "@/server/competitions/competition-part-edits";
import { assertNoPendingHostCheck } from "@/server/host-trust/host-check-drafts";
import {
  assertRoundsWithinSchedule,
  parseCompetitionRoundsInput,
  type CompetitionRoundInput,
  type RoundScheduleWindow,
} from "@/server/competitions/competition-rounds-core";

export type CompetitionRoundRecord = {
  id: string;
  title: string;
  description: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
  platformLabel: string | null;
  sortOrder: number;
};

const selectRoundsByCompetition = async (
  competitionId: string,
  db: Database,
): Promise<CompetitionRoundRecord[]> =>
  db
    .select({
      id: competitionRounds.id,
      title: competitionRounds.title,
      description: competitionRounds.description,
      startsAt: competitionRounds.startsAt,
      endsAt: competitionRounds.endsAt,
      platformLabel: competitionRounds.platformLabel,
      sortOrder: competitionRounds.sortOrder,
    })
    .from(competitionRounds)
    .where(eq(competitionRounds.competitionId, competitionId))
    .orderBy(asc(competitionRounds.sortOrder));

// The parts of a round that the public page shows, in a form that compares by value.
const toComparableRound = (round: CompetitionRoundInput) => ({
  title: round.title,
  description: round.description,
  platformLabel: round.platformLabel,
  startsAt: round.startsAt?.getTime() ?? null,
  endsAt: round.endsAt?.getTime() ?? null,
});

const roundListsMatch = (
  storedRounds: CompetitionRoundRecord[],
  rounds: CompetitionRoundInput[],
): boolean => {
  const storedKey = JSON.stringify(storedRounds.map(toComparableRound));
  const nextKey = JSON.stringify(rounds.map(toComparableRound));
  return storedKey === nextKey;
};

// The rounds are public on a live competition: its page shows each round's title, description,
// platform label and dates, in order. A host whose trust staff removed keeps them as they are there.
// A save that resends the stored rounds in their order goes through.
const assertRoundsUnchangedByRemovedHost = async (
  actorUserId: string,
  competition: CompetitionRow,
  rounds: CompetitionRoundInput[],
  db: Database,
): Promise<void> => {
  if (competition.status !== "published") return;
  const storedRounds = await selectRoundsByCompetition(competition.id, db);
  const changedFields = roundListsMatch(storedRounds, rounds) ? [] : ["rounds"];
  await assertPublicFieldsUnchangedByRemovedHost(actorUserId, changedFields, db);
};

// Pendaftaran tutup on the Linimasa is the first close of a cabang still running. A competition
// without cabang closes at its own registration end.
const readRoundScheduleWindow = async (
  competition: CompetitionRow,
  db: Database,
): Promise<RoundScheduleWindow> => {
  const [firstClose] = await db
    .select({ at: min(competitionCategories.registrationEndAt) })
    .from(competitionCategories)
    .where(
      and(
        eq(competitionCategories.competitionId, competition.id),
        isNull(competitionCategories.cancelledAt),
      ),
    );
  return {
    registrationCloseAt: firstClose?.at ?? competition.registrationEndAt,
    eventEndAt: competition.eventEndAt,
  };
};

// Owner/staff read for the authoring surface.
export const getCompetitionRoundsForEditor = async (
  actorUserId: string,
  competitionId: string,
  db: Database = getDb(),
): Promise<CompetitionRoundRecord[]> => {
  const { competition } = await assertCompetitionAccess(actorUserId, competitionId, "member", db);
  return selectRoundsByCompetition(competition.id, db);
};

// Full replacement of a competition's round list. sort_order is assigned from array order.
export const setCompetitionRoundsForEditor = async (
  actorUserId: string,
  competitionId: string,
  payload: unknown,
  db: Database = getDb(),
): Promise<CompetitionRoundRecord[]> => {
  const { competition } = await assertCompetitionAccess(actorUserId, competitionId, "member", db);
  const partSave: CompetitionPartSave = {
    competitionId: competition.id,
    part: "stages",
    scopeId: competition.id,
    actorUserId,
    seenEditedAt: readSeenEditedAt(payload),
  };
  assertCompetitionIsHosted(competition, competitionNotHostedError);
  assertCompetitionNotFrozenForOrganizer(competition);
  const rounds: CompetitionRoundInput[] = parseCompetitionRoundsInput(payload);
  assertRoundsWithinSchedule(rounds, await readRoundScheduleWindow(competition, db));
  await assertRoundsUnchangedByRemovedHost(actorUserId, competition, rounds, db);

  await db.transaction(async (tx) => {
    const writeRounds = async () => {
      await assertNoPendingHostCheck(tx, competition.id);
      await assertPublishedHostedHasContact(tx, competition);
      const storedRounds = await selectRoundsByCompetition(competition.id, tx);
      await tx.delete(competitionRounds).where(eq(competitionRounds.competitionId, competition.id));
      if (rounds.length > 0) {
        await tx.insert(competitionRounds).values(
          rounds.map((round, index) => ({
            competitionId: competition.id,
            sortOrder: index,
            title: round.title,
            description: round.description,
            startsAt: round.startsAt,
            endsAt: round.endsAt,
            platformLabel: round.platformLabel,
          })),
        );
      }
      return { result: undefined, changedThePart: !roundListsMatch(storedRounds, rounds) };
    };

    return saveUnlessColleagueChangedPart(tx, partSave, writeRounds, {
      refusesFrozenCompetition: true,
      assertPublicFieldsKept: (current) =>
        assertRoundsUnchangedByRemovedHost(actorUserId, current, rounds, tx),
    });
  });

  return selectRoundsByCompetition(competition.id, db);
};
