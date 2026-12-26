// @vitest-environment node
//
// A DELETED ACCOUNT IN A TEAM, AGAINST A REAL DATABASE.
//
// The account is deleted by the production deletion, and the team is read and changed through the
// services the routes call. Each test runs inside one transaction that is rolled back.

import { TransactionRollbackError, and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  competitionRegistrations,
  competitions,
  teamInvitations,
  teamMemberships,
  teams,
} from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import {
  deleteAccount,
  membershipIdOf,
  seedPerson,
  seedTeam,
  seedTeamCompetition,
  type SeededPerson,
  type SeededTeamCompetition,
} from "@/server/testing/team-seed";
import {
  getParticipantRemovalPanelData,
  removeParticipant,
} from "@/server/participants/participant-removal-service";
import { offerCaptainRole } from "@/server/teams/team-captain-offer-service";
import { settleTeamsAtRegistrationClose } from "@/server/teams/team-close-check-service";
import { submitTeamRegistration } from "@/server/teams/team-registration-service";
import { acceptTeamInvitationForUser, inviteTeamMember } from "@/server/teams/team-service";

vi.mock("@/server/async/enqueue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/async/enqueue")>()),
  enqueueTeamInvitationDispatch: vi.fn(async () => undefined),
  enqueueRegistrationConfirmed: vi.fn(async () => undefined),
  enqueueParticipantRemoved: vi.fn(async () => undefined),
  enqueueTeamCaptainChanged: vi.fn(async () => undefined),
  enqueueTeamCaptainOfferReceived: vi.fn(async () => undefined),
  enqueueCompetitionSearchSync: vi.fn(async () => undefined),
}));

vi.mock("@/server/storage/r2.client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/storage/r2.client")>()),
  isR2Available: () => true,
  listObjects: async () => [],
  deleteObject: async () => undefined,
}));

const MARKER = "teamdeleted";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

const inRollback = async (body: (tx: Tx) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("no database");
  try {
    await db.transaction(async (tx) => {
      await body(tx);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

type World = {
  competition: SeededTeamCompetition;
  captain: SeededPerson;
  members: SeededPerson[];
  teamId: string;
};

const seedWorld = async (
  tx: Tx,
  size: { minTeamSize: number; maxTeamSize: number },
  memberCount: number,
): Promise<World> => {
  const competition = await seedTeamCompetition(tx, MARKER, size);
  const captain = await seedPerson(tx, MARKER);
  const members: SeededPerson[] = [];
  for (let index = 0; index < memberCount; index += 1) {
    members.push(await seedPerson(tx, MARKER));
  }
  const teamId = await seedTeam(tx, competition, captain, members);
  return { competition, captain, members, teamId };
};

const register = (tx: Tx, world: World) =>
  submitTeamRegistration(
    world.captain.id,
    world.competition.competitionId,
    world.teamId,
    tx as never,
  );

const invite = (tx: Tx, world: World, invitee: SeededPerson) =>
  inviteTeamMember(
    world.captain.id,
    world.teamId,
    { invitedIdentifier: invitee.username },
    tx as never,
  );

const activeUserIdsOf = async (tx: Tx, teamId: string): Promise<string[]> => {
  const rows = await tx
    .select({ userId: teamMemberships.userId })
    .from(teamMemberships)
    .where(and(eq(teamMemberships.teamId, teamId), eq(teamMemberships.status, "active")));
  return rows.map((row) => row.userId).sort();
};

const registrationsOf = async (tx: Tx, teamId: string) =>
  tx
    .select({
      id: competitionRegistrations.id,
      studentId: competitionRegistrations.studentId,
      status: competitionRegistrations.status,
    })
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.teamId, teamId));

const confirmedUserIdsOf = async (tx: Tx, teamId: string): Promise<string[]> => {
  const rows = await registrationsOf(tx, teamId);
  const confirmed = rows.filter((row) => row.status === "confirmed");
  return confirmed.map((row) => row.studentId).sort();
};

const registrationIdOf = async (tx: Tx, teamId: string, userId: string): Promise<string> => {
  const rows = await registrationsOf(tx, teamId);
  return rows.find((row) => row.studentId === userId)!.id;
};

const idsOf = (...people: SeededPerson[]): string[] => people.map((person) => person.id).sort();

const removeByHost = async (
  tx: Tx,
  world: World,
  target: SeededPerson,
  newCaptain: SeededPerson | null = null,
) => {
  const registrationId = await registrationIdOf(tx, world.teamId, target.id);
  return removeParticipant(
    {
      actorUserId: world.competition.organiserId,
      institutionId: world.competition.institutionId,
      competitionId: world.competition.competitionId,
      registrationId,
      reason: "Melanggar ketentuan lomba",
      confirmWholeTeam: false,
      newCaptainUserId: newCaptain?.id ?? null,
      now: new Date(),
    },
    tx as never,
  );
};

// A registered team of four with a minimum of three, whose last member deleted their account after
// the registration.
const seedRegisteredFour = async (tx: Tx, minTeamSize: number): Promise<World> => {
  const world = await seedWorld(tx, { minTeamSize, maxTeamSize: 5 }, 3);
  await register(tx, world);
  await deleteAccount(tx, MARKER, world.members[2]!);
  return world;
};

describe.skipIf(skipWithoutDatabase)("the seats of a team with a deleted account", () => {
  it("lets a forming team invite into the seat of a deleted member, and no further", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { minTeamSize: 2, maxTeamSize: 3 }, 2);
      const first = await seedPerson(tx, MARKER);
      const second = await seedPerson(tx, MARKER);
      await deleteAccount(tx, MARKER, world.members[1]!);

      await expect(invite(tx, world, first)).resolves.toMatchObject({ id: expect.any(String) });
      await expect(invite(tx, world, second)).rejects.toMatchObject({ code: "team_at_capacity" });
    });
  }, 60_000);

  it("gives a registered team no free seat for an account deleted afterwards", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { minTeamSize: 2, maxTeamSize: 3 }, 2);
      const invitee = await seedPerson(tx, MARKER);
      await register(tx, world);
      await deleteAccount(tx, MARKER, world.members[1]!);

      await expect(invite(tx, world, invitee)).rejects.toMatchObject({ code: "team_at_capacity" });
    });
  }, 60_000);

  it("lets the invited person of a full free team accept after the registration", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { minTeamSize: 2, maxTeamSize: 3 }, 2);
      const [live, gone] = world.members;
      const invitee = await seedPerson(tx, MARKER);
      await deleteAccount(tx, MARKER, gone!);
      const invitation = await invite(tx, world, invitee);
      await register(tx, world);

      const activeAfterRegistration = await activeUserIdsOf(tx, world.teamId);
      const confirmedAfterRegistration = await confirmedUserIdsOf(tx, world.teamId);
      await acceptTeamInvitationForUser(invitation.id, invitee.id, tx as never);

      expect(activeAfterRegistration).toEqual(idsOf(world.captain, live!));
      expect(confirmedAfterRegistration).toEqual(activeAfterRegistration);
      const [accepted] = await tx
        .select({ status: teamInvitations.status })
        .from(teamInvitations)
        .where(eq(teamInvitations.id, invitation.id));
      expect(accepted!.status).toBe("accepted");
      expect(await activeUserIdsOf(tx, world.teamId)).toEqual(idsOf(world.captain, live!, invitee));
    });
  }, 60_000);

  it("keeps a registered free team at the close with a deleted member", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { minTeamSize: 3, maxTeamSize: 4 }, 2);
      await register(tx, world);
      await deleteAccount(tx, MARKER, world.members[1]!);
      // A second team of the same cabang that is one member short, so that the check is seen to run.
      const shortCaptain = await seedPerson(tx, MARKER);
      const shortMembers = [await seedPerson(tx, MARKER), await seedPerson(tx, MARKER)];
      const shortTeamId = await seedTeam(tx, world.competition, shortCaptain, shortMembers);
      await submitTeamRegistration(
        shortCaptain.id,
        world.competition.competitionId,
        shortTeamId,
        tx as never,
      );
      await tx
        .update(teamMemberships)
        .set({ status: "removed" })
        .where(eq(teamMemberships.id, await membershipIdOf(tx, shortTeamId, shortMembers[1]!.id)));
      const closedAt = new Date(Date.now() - 60_000);
      const { competitionId } = world.competition;
      await tx
        .update(competitions)
        .set({ registrationEndAt: closedAt })
        .where(eq(competitions.id, competitionId));
      await tx
        .update(competitionCategories)
        .set({ registrationEndAt: closedAt })
        .where(eq(competitionCategories.competitionId, competitionId));

      const settled = await settleTeamsAtRegistrationClose(competitionId, new Date(), tx as never);

      expect(settled.cancelledTeams.map((team) => team.teamId)).toEqual([shortTeamId]);
      const [kept] = await tx
        .select({ status: teams.status })
        .from(teams)
        .where(eq(teams.id, world.teamId));
      expect(kept!.status).toBe("submitted");
      expect(await confirmedUserIdsOf(tx, world.teamId)).toEqual(
        idsOf(world.captain, ...world.members),
      );
    });
  }, 60_000);
});

describe.skipIf(skipWithoutDatabase)("the captain role and a deleted account", () => {
  it("refuses an offer to a deleted account, by membership and by account", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { minTeamSize: 2, maxTeamSize: 4 }, 2);
      const gone = world.members[1]!;
      await deleteAccount(tx, MARKER, gone);
      const membershipId = await membershipIdOf(tx, world.teamId, gone.id);

      for (const target of [{ membershipId }, { userId: gone.id }]) {
        const offer = offerCaptainRole(world.captain.id, world.teamId, target, tx as never);

        await expect(offer).rejects.toMatchObject({ code: "captain_offer_target_invalid" });
      }
    });
  }, 60_000);

  it("refuses a membership of another team", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { minTeamSize: 2, maxTeamSize: 4 }, 1);
      const otherCaptain = await seedPerson(tx, MARKER);
      const otherTeamId = await seedTeam(tx, world.competition, otherCaptain, []);
      const membershipId = await membershipIdOf(tx, otherTeamId, otherCaptain.id);

      const offer = offerCaptainRole(world.captain.id, world.teamId, { membershipId }, tx as never);

      await expect(offer).rejects.toMatchObject({ code: "captain_offer_target_invalid" });
    });
  }, 60_000);
});

describe.skipIf(skipWithoutDatabase)("a host removal in a team with a deleted account", () => {
  it("removes the deleted one of four with a minimum of three and keeps three", async () => {
    await inRollback(async (tx) => {
      const world = await seedRegisteredFour(tx, 3);
      const [first, second, gone] = world.members;

      await removeByHost(tx, world, gone!);

      expect(await confirmedUserIdsOf(tx, world.teamId)).toEqual(
        idsOf(world.captain, first!, second!),
      );
    });
  }, 60_000);

  it("needs the whole team when the live members left would be below the minimum", async () => {
    await inRollback(async (tx) => {
      const world = await seedRegisteredFour(tx, 3);

      const removal = removeByHost(tx, world, world.members[1]!);

      await expect(removal).rejects.toMatchObject({ code: "team_removal_needs_whole_team" });
    });
  }, 60_000);

  it("hands the captain role to no deleted account", async () => {
    await inRollback(async (tx) => {
      const world = await seedRegisteredFour(tx, 2);

      const removal = removeByHost(tx, world, world.captain, world.members[2]!);

      await expect(removal).rejects.toMatchObject({ code: "team_removal_new_captain_invalid" });
    });
  }, 60_000);

  it("offers the host no deleted account as the next captain", async () => {
    await inRollback(async (tx) => {
      const world = await seedRegisteredFour(tx, 2);
      const [first, second] = world.members;

      const panel = await getParticipantRemovalPanelData(
        {
          institutionId: world.competition.institutionId,
          competitionId: world.competition.competitionId,
          registrationId: await registrationIdOf(tx, world.teamId, world.captain.id),
          now: new Date(),
        },
        tx as never,
      );

      if (panel.kind !== "removable") throw new Error(`the panel is ${panel.kind}`);
      const offered = panel.otherMembers.map((member) => member.userId).sort();
      expect(offered).toEqual(idsOf(first!, second!));
    });
  }, 60_000);
});
