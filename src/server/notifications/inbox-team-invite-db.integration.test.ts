// @vitest-environment node
//
// WHICH TEAM INVITATIONS THE INBOX SHOWS, AND WHETHER AN ACCEPT JOINS A REGISTERED TEAM, AGAINST A
// REAL DATABASE.
//
// Each test runs inside one transaction that is rolled back.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  competitionCategoryFeeWaves,
  competitionRegistrations,
  competitions,
  institutionMemberships,
  teamInvitations,
  teams,
  users,
} from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { freezeCompetition } from "@/server/competitions/competition-freeze-service";
import { cancelCompetitionForInsufficientParticipation } from "@/server/competitions/competition-participation-service";
import { createCompetitionReport } from "@/server/competitions/competition-report-service";
import { removeMember } from "@/server/institution-members/member-service";
import {
  countUnreadInboxItems,
  listOpenTeamRequests,
  listUserInbox,
} from "@/server/notifications/inbox-service";
import {
  removeParticipant,
  undoParticipantRemoval,
} from "@/server/participants/participant-removal-service";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import {
  membershipIdOf,
  seedPerson,
  seedTeam,
  seedTeamCompetition,
  type SeededPerson,
  type SeededTeamCompetition,
} from "@/server/testing/team-seed";
import { hashToken } from "@/server/teams/team-core";
import { submitTeamRegistration } from "@/server/teams/team-registration-service";
import {
  acceptTeamInvitationForUser,
  declineTeamInvitationForUser,
  removeTeamMember,
} from "@/server/teams/team-service";

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const silencedEnqueues = Object.fromEntries(
    Object.keys(actual)
      .filter((name) => name.startsWith("enqueue"))
      .map((name) => [name, vi.fn(async () => undefined)]),
  );
  return { ...actual, ...silencedEnqueues };
});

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

const DAY_MS = 24 * 60 * 60 * 1000;

// What the page, the number beside the bell and the tool of a connected person each give.
const readInboxThreeWays = async (tx: Tx, userId: string) => {
  const items = await listUserInbox(userId, tx);
  const number = await countUnreadInboxItems(userId, tx);
  const { requests, total } = await listOpenTeamRequests(userId, tx);
  return {
    listed: items.map((item) => item.id).sort(),
    number,
    requested: requests.map((request) => request.teamName).sort(),
    total,
  };
};

const NO_INVITATION = { listed: [], number: 0, requested: [], total: 0 };

// An invitation the person can still decline and cannot accept: the page and the number show it,
// the tool does not.
const invitationOnThePageAlone = (id: string) => ({
  listed: [id],
  number: 1,
  requested: [],
  total: 0,
});

const teamNameOf = async (tx: Tx, teamId: string): Promise<string> => {
  const [row] = await tx.select({ name: teams.name }).from(teams).where(eq(teams.id, teamId));
  return row!.name;
};

const invitationsShown = async (tx: Tx, invitations: { id: string; teamId: string }[]) => {
  const teamNames: string[] = [];
  for (const { teamId } of invitations) teamNames.push(await teamNameOf(tx, teamId));
  return {
    listed: invitations.map(({ id }) => id).sort(),
    number: invitations.length,
    requested: teamNames.sort(),
    total: invitations.length,
  };
};

// A published cabang keeps its list, so the site has no way to add a second one.
const plantSecondCabang = async (tx: Tx, competition: SeededTeamCompetition) => {
  const [first] = await tx
    .select()
    .from(competitionCategories)
    .where(eq(competitionCategories.id, competition.categoryId));
  const [second] = await tx
    .insert(competitionCategories)
    .values({ ...first!, id: randomUUID(), position: 1, title: "Cabang Kedua" })
    .returning({ id: competitionCategories.id });
  return { ...competition, categoryId: second!.id };
};

const registrationIdOf = async (tx: Tx, userId: string, competitionId: string) => {
  const [row] = await tx
    .select({ id: competitionRegistrations.id })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.studentId, userId),
        eq(competitionRegistrations.competitionId, competitionId),
      ),
    );
  return row!.id;
};

const freezeOnReport = async (tx: Tx, competitionId: string): Promise<void> => {
  const reporter = await seedPerson(tx, MARKER);
  const staff = await seedPerson(tx, MARKER);
  await tx.update(users).set({ role: "platform_ops" }).where(eq(users.id, staff.id));
  const report = await createCompetitionReport(
    reporter.id,
    competitionId,
    { reason: "penipuan", note: "Panitia minta transfer ke rekening pribadi" },
    tx,
  );
  await freezeCompetition(
    staff.id,
    competitionId,
    { reportIds: [report.id], guidelineItem: "tanpa-kata-sandi", note: "Sedang ditinjau" },
    tx,
  );
};

describe.skipIf(skipWithoutDatabase)("a team invitation that cannot be taken", () => {
  it("is left out once its team is registered in a cabang that charges", async () => {
    await inRollback(async (tx) => {
      const invitee = await seedPerson(tx, MARKER);
      const { competition, captain, teamId } = await seedFormingTeam(tx);
      await tx
        .insert(competitionCategoryFeeWaves)
        .values({ categoryId: competition.categoryId, position: 0, amount: 150_000 });
      const id = await inviteToTeam(tx, teamId, captain, invitee);

      const whileForming = await readInboxThreeWays(tx, invitee.id);
      // Planted: a registration in a cabang that charges needs a fee rule of the platform.
      await tx.update(teams).set({ status: "submitted" }).where(eq(teams.id, teamId));
      const onceRegistered = await readInboxThreeWays(tx, invitee.id);

      expect(whileForming).toEqual(await invitationsShown(tx, [{ id, teamId }]));
      expect(onceRegistered).toEqual(NO_INVITATION);
    });
  });

  it("is off the list of the tool while the person holds a team in the same cabang", async () => {
    await inRollback(async (tx) => {
      const invitee = await seedPerson(tx, MARKER);
      const { competition, captain, teamId } = await seedFormingTeam(tx);
      const otherCaptain = await seedPerson(tx, MARKER);
      const heldTeamId = await seedTeam(tx, competition, otherCaptain, [invitee]);
      const id = await inviteToTeam(tx, teamId, captain, invitee);

      const whileHolding = await readInboxThreeWays(tx, invitee.id);
      const membershipId = await membershipIdOf(tx, heldTeamId, invitee.id);
      await removeTeamMember(invitee.id, heldTeamId, membershipId, tx);
      const afterLeaving = await readInboxThreeWays(tx, invitee.id);

      expect(whileHolding).toEqual(invitationOnThePageAlone(id));
      expect(afterLeaving).toEqual(await invitationsShown(tx, [{ id, teamId }]));
    });
  });

  it("can be declined while the person holds a team in the same cabang", async () => {
    await inRollback(async (tx) => {
      const invitee = await seedPerson(tx, MARKER);
      const { competition, captain, teamId } = await seedFormingTeam(tx);
      const otherCaptain = await seedPerson(tx, MARKER);
      await seedTeam(tx, competition, otherCaptain, [invitee]);
      await inviteToTeam(tx, teamId, captain, invitee);

      const [listed] = await listUserInbox(invitee.id, tx);
      await declineTeamInvitationForUser(listed!.id, invitee.id, tx);
      const onceDeclined = await readInboxThreeWays(tx, invitee.id);

      expect(onceDeclined).toEqual(NO_INVITATION);
    });
  });

  it("is off the list of the tool while the organizer's removal of the person stands", async () => {
    await inRollback(async (tx) => {
      const competition = await seedTeamCompetition(tx, MARKER, {
        minTeamSize: 2,
        maxTeamSize: 8,
      });
      const captain = await seedPerson(tx, MARKER);
      const invitee = await seedPerson(tx, MARKER);
      const teammate = await seedPerson(tx, MARKER);
      const registeredTeamId = await seedTeam(tx, competition, captain, [invitee, teammate]);
      const { competitionId, institutionId, organiserId } = competition;
      await submitTeamRegistration(captain.id, competitionId, registeredTeamId, tx);
      // The invitation is of another cabang, so the team the undo gives back does not rule it out.
      const otherCabang = await plantSecondCabang(tx, competition);
      const otherCaptain = await seedPerson(tx, MARKER);
      const teamId = await seedTeam(tx, otherCabang, otherCaptain, []);
      const id = await inviteToTeam(tx, teamId, otherCaptain, invitee);
      const registrationId = await registrationIdOf(tx, invitee.id, competitionId);
      const target = { actorUserId: organiserId, institutionId, competitionId, registrationId };

      const beforeRemoval = await readInboxThreeWays(tx, invitee.id);
      await removeParticipant(
        {
          ...target,
          reason: "Data tidak sesuai ketentuan lomba.",
          confirmWholeTeam: false,
          newCaptainUserId: null,
          now: new Date(),
        },
        tx,
      );
      const whileRemoved = await readInboxThreeWays(tx, invitee.id);
      await undoParticipantRemoval({ ...target, now: new Date() }, tx);
      const afterUndo = await readInboxThreeWays(tx, invitee.id);

      const shown = await invitationsShown(tx, [{ id, teamId }]);
      expect(beforeRemoval).toEqual(shown);
      expect(whileRemoved).toEqual(invitationOnThePageAlone(id));
      expect(afterUndo).toEqual(shown);
    });
  });

  it("is left out while the organizer's removal of its whole team stands", async () => {
    await inRollback(async (tx) => {
      const invitee = await seedPerson(tx, MARKER);
      const { competition, captain, teamId } = await seedFormingTeam(tx);
      const { competitionId, institutionId, organiserId } = competition;
      await submitTeamRegistration(captain.id, competitionId, teamId, tx);
      const id = await inviteToTeam(tx, teamId, captain, invitee);
      const registrationId = await registrationIdOf(tx, captain.id, competitionId);
      const target = { actorUserId: organiserId, institutionId, competitionId, registrationId };

      const beforeRemoval = await readInboxThreeWays(tx, invitee.id);
      await removeParticipant(
        {
          ...target,
          reason: "Data tidak sesuai ketentuan lomba.",
          confirmWholeTeam: true,
          newCaptainUserId: null,
          now: new Date(),
        },
        tx,
      );
      const whileRemoved = await readInboxThreeWays(tx, invitee.id);
      await undoParticipantRemoval({ ...target, now: new Date() }, tx);
      const afterUndo = await readInboxThreeWays(tx, invitee.id);

      const shown = await invitationsShown(tx, [{ id, teamId }]);
      expect(beforeRemoval).toEqual(shown);
      expect(whileRemoved).toEqual(NO_INVITATION);
      expect(afterUndo).toEqual(shown);
    });
  });

  it("is off the list of the tool while the person is active staff of the organizer", async () => {
    await inRollback(async (tx) => {
      const invitee = await seedPerson(tx, MARKER);
      const { competition, captain, teamId } = await seedFormingTeam(tx);
      const [membership] = await tx
        .insert(institutionMemberships)
        .values({
          institutionId: competition.institutionId,
          userId: invitee.id,
          membershipRole: "institution_staff",
          status: "active",
        })
        .returning({ id: institutionMemberships.id });
      const id = await inviteToTeam(tx, teamId, captain, invitee);

      const whileStaff = await readInboxThreeWays(tx, invitee.id);
      await removeMember(competition.organiserId, competition.institutionSlug, membership!.id, tx);
      const afterTheMembershipEnded = await readInboxThreeWays(tx, invitee.id);

      expect(whileStaff).toEqual(invitationOnThePageAlone(id));
      expect(afterTheMembershipEnded).toEqual(await invitationsShown(tx, [{ id, teamId }]));
    });
  });

  it("is left out once the competition is cancelled", async () => {
    await inRollback(async (tx) => {
      const invitee = await seedPerson(tx, MARKER);
      const { competition, captain, teamId } = await seedFormingTeam(tx);
      const { competitionId, organiserId } = competition;
      // The minimum of the competition is planted: the cabang save does not write one.
      await tx
        .update(competitions)
        .set({ minimumParticipantEntries: 3 })
        .where(eq(competitions.id, competitionId));
      const id = await inviteToTeam(tx, teamId, captain, invitee);

      const before = await readInboxThreeWays(tx, invitee.id);
      const afterTheClose = new Date(Date.now() + 31 * DAY_MS);
      await cancelCompetitionForInsufficientParticipation(
        organiserId,
        competitionId,
        tx,
        afterTheClose,
      );
      const onceCancelled = await readInboxThreeWays(tx, invitee.id);

      expect(before).toEqual(await invitationsShown(tx, [{ id, teamId }]));
      expect(onceCancelled).toEqual(NO_INVITATION);
    });
  });

  it("is still shown for a full team and for a frozen competition", async () => {
    await inRollback(async (tx) => {
      const invitee = await seedPerson(tx, MARKER);
      const pair = await seedTeamCompetition(tx, MARKER, { minTeamSize: 2, maxTeamSize: 2 });
      const pairCaptain = await seedPerson(tx, MARKER);
      const pairMember = await seedPerson(tx, MARKER);
      const fullTeamId = await seedTeam(tx, pair, pairCaptain, [pairMember]);
      const checked = await seedFormingTeam(tx);
      const toFull = await inviteToTeam(tx, fullTeamId, pairCaptain, invitee);
      const toFrozen = await inviteToTeam(tx, checked.teamId, checked.captain, invitee);
      await freezeOnReport(tx, checked.competition.competitionId);

      const answered = await readInboxThreeWays(tx, invitee.id);

      expect(answered).toEqual(
        await invitationsShown(tx, [
          { id: toFull, teamId: fullTeamId },
          { id: toFrozen, teamId: checked.teamId },
        ]),
      );
    });
  });
});
