// @vitest-environment node
//
// WHETHER AN ACCEPT IN THE INBOX JOINS A REGISTERED TEAM, AGAINST A REAL DATABASE.
//
// Each test runs inside one transaction that is rolled back.

import { TransactionRollbackError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import { competitionCategoryFeeWaves, teamInvitations, teams } from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { listUserInbox } from "@/server/notifications/inbox-service";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import {
  seedPerson,
  seedTeam,
  seedTeamCompetition,
  type SeededPerson,
} from "@/server/testing/team-seed";
import { hashToken } from "@/server/teams/team-core";
import { submitTeamRegistration } from "@/server/teams/team-registration-service";
import { acceptTeamInvitationForUser } from "@/server/teams/team-service";

vi.mock("@/server/async/enqueue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/async/enqueue")>()),
  enqueueRegistrationConfirmed: vi.fn(async () => undefined),
}));

const MARKER = "inboxteam";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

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

afterAll(async () => {
  await client?.end();
});

const seedFormingTeam = async (tx: Tx) => {
  const competition = await seedTeamCompetition(tx, MARKER, { minTeamSize: 2, maxTeamSize: 8 });
  const captain = await seedPerson(tx, MARKER);
  const member = await seedPerson(tx, MARKER);
  const teamId = await seedTeam(tx, competition, captain, [member]);
  return { competition, captain, teamId };
};

const inviteToTeam = async (
  tx: Tx,
  teamId: string,
  captain: SeededPerson,
  invitee: SeededPerson,
): Promise<string> => {
  const [row] = await tx
    .insert(teamInvitations)
    .values({
      teamId,
      invitedByUserId: captain.id,
      invitedEmail: invitee.email,
      targetUserId: invitee.id,
      tokenHash: hashToken(`${teamId}:${invitee.id}`),
      status: "pending",
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    })
    .returning({ id: teamInvitations.id });
  return row!.id;
};

describe.skipIf(skipWithoutDatabase)("a team invitation in the inbox", () => {
  it("joins a registered team only for a free team that is registered", async () => {
    await inRollback(async (tx) => {
      const invitee = await seedPerson(tx, MARKER);
      const registered = await seedFormingTeam(tx);
      const unregistered = await seedFormingTeam(tx);
      const paid = await seedFormingTeam(tx);

      await submitTeamRegistration(
        registered.captain.id,
        registered.competition.competitionId,
        registered.teamId,
        tx,
      );
      await tx
        .insert(competitionCategoryFeeWaves)
        .values({ categoryId: paid.competition.categoryId, position: 0, amount: 150_000 });
      await tx.update(teams).set({ status: "submitted" }).where(eq(teams.id, paid.teamId));

      const registeredInvite = await inviteToTeam(
        tx,
        registered.teamId,
        registered.captain,
        invitee,
      );
      const unregisteredInvite = await inviteToTeam(
        tx,
        unregistered.teamId,
        unregistered.captain,
        invitee,
      );
      const paidInvite = await inviteToTeam(tx, paid.teamId, paid.captain, invitee);

      const items = await listUserInbox(invitee.id, tx);

      const joinsByInvitation = Object.fromEntries(
        items.map((item) => [
          item.id,
          item.kind === "team_invite" ? item.joinsRegisteredTeam : undefined,
        ]),
      );
      expect(joinsByInvitation).toEqual({
        [registeredInvite]: true,
        [unregisteredInvite]: false,
        [paidInvite]: false,
      });
    });
  });

  it("answers an accept with whether it registered the invitee", async () => {
    await inRollback(async (tx) => {
      const invitee = await seedPerson(tx, MARKER);
      const registered = await seedFormingTeam(tx);
      const unregistered = await seedFormingTeam(tx);
      await submitTeamRegistration(
        registered.captain.id,
        registered.competition.competitionId,
        registered.teamId,
        tx,
      );
      const registeredInvite = await inviteToTeam(
        tx,
        registered.teamId,
        registered.captain,
        invitee,
      );
      const unregisteredInvite = await inviteToTeam(
        tx,
        unregistered.teamId,
        unregistered.captain,
        invitee,
      );

      const joinedRegistered = await acceptTeamInvitationForUser(registeredInvite, invitee.id, tx);
      const joinedUnregistered = await acceptTeamInvitationForUser(
        unregisteredInvite,
        invitee.id,
        tx,
      );

      expect(joinedRegistered).toEqual({ teamId: registered.teamId, isRegistered: true });
      expect(joinedUnregistered).toEqual({ teamId: unregistered.teamId, isRegistered: false });
    });
  });
});
