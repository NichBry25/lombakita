// @vitest-environment node

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/server/db/schema";
import {
  competitionRegistrations,
  competitions,
  institutionMemberships,
  institutions,
  teamInvitations,
  teamMemberships,
  teams,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import type { Database } from "@/server/db/client";

const DATABASE_URL = TEST_DATABASE_URL;
const client = DATABASE_URL ? postgres(DATABASE_URL, { max: 1 }) : null;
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

const enqueueSpies = vi.hoisted(() => ({
  enqueueCompetitionEdited: vi.fn(),
  enqueueCompetitionCancelled: vi.fn(),
  enqueueCompetitionSearchSync: vi.fn(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  return { ...actual, ...enqueueSpies };
});

// Two tests stand in for a failing invite move. While the flag is off, every test runs the real move.
const closeMoveState = vi.hoisted(() => ({ failNext: false }));

vi.mock("@/server/teams/team-invitation-expiry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/teams/team-invitation-expiry")>();
  return {
    ...actual,
    moveOpenTeamInvitationsOfCabangToClose: (
      ...args: Parameters<typeof actual.moveOpenTeamInvitationsOfCabangToClose>
    ) => {
      if (closeMoveState.failNext) throw new Error("the invite move failed");
      return actual.moveOpenTeamInvitationsOfCabangToClose(...args);
    },
  };
});

import { setHostedCategoriesForEditor } from "@/server/competitions/hosted-cabang-service";
import {
  insertHostedCategory,
  loadHostedCategories,
} from "@/server/competitions/hosted-cabang-store";
import { dateAndTimeOf } from "@/server/reposts/repost-category-store";
import { hashToken } from "@/server/teams/team-core";

beforeAll(() => {
  closeMoveState.failNext = false;
});

beforeEach(() => {
  closeMoveState.failNext = false;
  for (const spy of Object.values(enqueueSpies)) {
    spy.mockReset();
    spy.mockResolvedValue({});
  }
});

let seq = 0;
const uniqueSuffix = (): string => `${Date.now().toString(36)}${seq++}`;

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

// A cabang holds its close to the minute, so the competition close that follows it does too.
const wholeMinute = (instant: Date): number =>
  Math.floor(instant.getTime() / MINUTE_MS) * MINUTE_MS;

const seedFirstCabang = async (tx: Tx, competitionId: string): Promise<void> => {
  const [competition] = await tx
    .select()
    .from(competitions)
    .where(eq(competitions.id, competitionId));
  await insertHostedCategory(
    tx,
    competitionId,
    {
      id: null,
      title: competition!.title,
      registrationEnd: dateAndTimeOf(competition!.registrationEndAt, true),
      submissionDeadline: dateAndTimeOf(competition!.eventEndAt, true),
      audience: [],
      mode: competition!.mode,
      minTeamSize: competition!.minTeamSize,
      maxTeamSize: competition!.maxTeamSize,
      feeState: "free",
      feeBasis: null,
      feeWaves: [],
      prizeTotalAmount: null,
      prizeFirstAmount: null,
      topics: [],
      description: null,
      minimumParticipantEntries: competition!.minimumParticipantEntries,
      groupLink: null,
      resultAnnouncement: dateAndTimeOf(competition!.resultAnnouncementAt, true),
    },
    0,
  );
};

const firstCabangIdOf = async (tx: Tx, competitionId: string): Promise<string> => {
  const [first] = await loadHostedCategories(tx, competitionId);
  return first!.id;
};

const seedCandidate = async (tx: Tx, label: string): Promise<{ id: string; email: string }> => {
  const username = `closemove_${label}_${uniqueSuffix()}`;
  const email = `${username}@example.test`;
  const [row] = await tx
    .insert(users)
    .values({ email, username, emailVerified: new Date(), candidateVerifiedAt: new Date() })
    .returning({ id: users.id });
  return { id: row!.id, email };
};

const seedCompetition = async (
  tx: Tx,
  input: {
    paid?: boolean;
    status?: "draft" | "published";
    // The state a staff freeze lift leaves a competition in when its close fell inside the freeze.
    waitingForDateCheck?: boolean;
  } = {},
): Promise<{ ownerId: string; competitionId: string; oldClose: Date }> => {
  const id = uniqueSuffix();
  const ownerUsername = `closemove_owner_${id}`;
  const [owner] = await tx
    .insert(users)
    .values({
      email: `${ownerUsername}@example.test`,
      username: ownerUsername,
      emailVerified: new Date(),
      role: "recruiter",
      recruiterVerifiedAt: new Date(),
      recruiterVerificationTier: "elevated",
    })
    .returning({ id: users.id });

  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `closemove-inst-${id}`,
      institutionType: "company",
      displayName: `Close Move ${id}`,
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id });

  await tx.insert(institutionMemberships).values({
    institutionId: institution!.id,
    userId: owner!.id,
    membershipRole: "institution_owner",
    status: "active",
  });

  const [competition] = await tx
    .insert(competitions)
    .values({
      institutionId: institution!.id,
      slug: `closemove-comp-${id}`,
      title: `Kompetisi tim ${id}`,
      description: "Deskripsi kompetisi untuk pengujian.",
      mode: "team",
      minTeamSize: 2,
      maxTeamSize: 4,
      status: input.status ?? "published",
      publishedAt: input.status === "draft" ? null : new Date(),
      registrationStartAt: new Date(Date.now() - 7 * DAY_MS),
      registrationEndAt: new Date(Date.now() + 14 * DAY_MS),
      eventStartAt: new Date(Date.now() + 30 * DAY_MS),
      eventEndAt: new Date(Date.now() + 31 * DAY_MS),
      resultAnnouncementAt: new Date(Date.now() + 40 * DAY_MS),
      dateCheckRequiredAt: input.waitingForDateCheck ? new Date() : null,
      feeAmount: input.paid ? 150_000 : null,
      feeCurrency: input.paid ? "IDR" : null,
    })
    .returning({ id: competitions.id, registrationEndAt: competitions.registrationEndAt });
  await tx.insert(schema.competitionContacts).values({
    competitionId: competition!.id,
    name: "Panitia Uji",
    phone: "6281234567890",
    roleLabel: "Panitia",
  });
  await seedFirstCabang(tx, competition!.id);

  return {
    ownerId: owner!.id,
    competitionId: competition!.id,
    oldClose: competition!.registrationEndAt!,
  };
};

const seedTeam = async (
  tx: Tx,
  input: { competitionId: string; status: "forming" | "submitted" },
): Promise<{ teamId: string; captainId: string }> => {
  const captain = await seedCandidate(tx, "captain");
  const budi = await seedCandidate(tx, "budi");
  const categoryId = await firstCabangIdOf(tx, input.competitionId);

  const [team] = await tx
    .insert(teams)
    .values({
      competitionId: input.competitionId,
      categoryId,
      captainId: captain.id,
      name: `Tim ${uniqueSuffix()}`,
      status: input.status,
    })
    .returning({ id: teams.id });

  await tx.insert(teamMemberships).values([
    { teamId: team!.id, userId: captain.id, role: "captain", status: "active" },
    { teamId: team!.id, userId: budi.id, role: "member", status: "active" },
  ]);

  if (input.status === "submitted") {
    await tx.insert(competitionRegistrations).values(
      [captain, budi].map((user) => ({
        competitionId: input.competitionId,
        categoryId,
        studentId: user.id,
        teamId: team!.id,
        registrationType: "team" as const,
        status: "confirmed" as const,
      })),
    );
  }

  return { teamId: team!.id, captainId: captain.id };
};

const seedInvitation = async (
  tx: Tx,
  input: {
    teamId: string;
    invitedByUserId: string;
    status: "pending" | "pending_claim" | "accepted";
    expiresAt: Date;
  },
): Promise<string> => {
  const [row] = await tx
    .insert(teamInvitations)
    .values({
      teamId: input.teamId,
      invitedByUserId: input.invitedByUserId,
      invitedEmail: `invitee_${uniqueSuffix()}@example.test`,
      tokenHash: hashToken(randomUUID()),
      status: input.status,
      expiresAt: input.expiresAt,
    })
    .returning({ id: teamInvitations.id });
  return row!.id;
};

const expiryOf = async (tx: Tx, invitationId: string): Promise<number> => {
  const [row] = await tx
    .select({ expiresAt: teamInvitations.expiresAt })
    .from(teamInvitations)
    .where(eq(teamInvitations.id, invitationId));
  return row!.expiresAt.getTime();
};

const closeOf = async (tx: Tx, competitionId: string): Promise<number> => {
  const [row] = await tx
    .select({ registrationEndAt: competitions.registrationEndAt })
    .from(competitions)
    .where(eq(competitions.id, competitionId));
  return row!.registrationEndAt!.getTime();
};

const moveCloseTo = async (tx: Tx, ownerId: string, competitionId: string, newClose: Date) => {
  const [first] = await loadHostedCategories(tx, competitionId);
  const categories = [{ ...first!, registrationEnd: dateAndTimeOf(newClose, true) }];
  await setHostedCategoriesForEditor(
    ownerId,
    competitionId,
    { categories },
    tx as unknown as Database,
  );
};

describe.skipIf(skipWithoutDatabase)(
  "a published competition's registration close outside the date check",
  () => {
    const blockedRefusal = {
      code: "competition_post_publish_blocked",
      httpStatus: 422,
      details: { blockedFields: ["categories.0.registrationEnd"] },
    };

    it("refuses a close one day later and keeps the stored close", async () => {
      await inRollback(async (tx) => {
        const { ownerId, competitionId, oldClose } = await seedCompetition(tx);

        await expect(
          moveCloseTo(tx, ownerId, competitionId, new Date(oldClose.getTime() + DAY_MS)),
        ).rejects.toMatchObject(blockedRefusal);

        expect(await closeOf(tx, competitionId)).toBe(oldClose.getTime());
      });
    });

    it("refuses a close one day earlier and keeps the stored close", async () => {
      await inRollback(async (tx) => {
        const { ownerId, competitionId, oldClose } = await seedCompetition(tx);

        await expect(
          moveCloseTo(tx, ownerId, competitionId, new Date(oldClose.getTime() - DAY_MS)),
        ).rejects.toMatchObject(blockedRefusal);

        expect(await closeOf(tx, competitionId)).toBe(oldClose.getTime());
      });
    });

    it("saves a close one day later while the competition waits for the date check", async () => {
      await inRollback(async (tx) => {
        const { ownerId, competitionId, oldClose } = await seedCompetition(tx, {
          waitingForDateCheck: true,
        });
        const laterClose = new Date(oldClose.getTime() + DAY_MS);

        await moveCloseTo(tx, ownerId, competitionId, laterClose);

        expect(await closeOf(tx, competitionId)).toBe(wholeMinute(laterClose));
      });
    });

    it("still refuses a close one day earlier while the competition waits for the date check", async () => {
      await inRollback(async (tx) => {
        const { ownerId, competitionId, oldClose } = await seedCompetition(tx, {
          waitingForDateCheck: true,
        });

        await expect(
          moveCloseTo(tx, ownerId, competitionId, new Date(oldClose.getTime() - DAY_MS)),
        ).rejects.toMatchObject(blockedRefusal);

        expect(await closeOf(tx, competitionId)).toBe(oldClose.getTime());
      });
    });
  },
);

describe.skipIf(skipWithoutDatabase)("moving a competition's registration close", () => {
  it("moves every open invite of the competition's forming and registered teams to the new close", async () => {
    await inRollback(async (tx) => {
      const { ownerId, competitionId, oldClose } = await seedCompetition(tx, {
        waitingForDateCheck: true,
      });
      const registered = await seedTeam(tx, { competitionId, status: "submitted" });
      const sariInvite = await seedInvitation(tx, {
        teamId: registered.teamId,
        invitedByUserId: registered.captainId,
        status: "pending",
        expiresAt: oldClose,
      });
      const claimInvite = await seedInvitation(tx, {
        teamId: registered.teamId,
        invitedByUserId: registered.captainId,
        status: "pending_claim",
        expiresAt: oldClose,
      });
      const ekoInvite = await seedInvitation(tx, {
        teamId: registered.teamId,
        invitedByUserId: registered.captainId,
        status: "accepted",
        expiresAt: oldClose,
      });
      const forming = await seedTeam(tx, { competitionId, status: "forming" });
      const formingInvite = await seedInvitation(tx, {
        teamId: forming.teamId,
        invitedByUserId: forming.captainId,
        status: "pending",
        expiresAt: new Date(Date.now() + 7 * DAY_MS),
      });
      const newClose = new Date(Date.now() + 18 * DAY_MS);

      await moveCloseTo(tx, ownerId, competitionId, newClose);

      expect(await closeOf(tx, competitionId)).toBe(wholeMinute(newClose));
      expect(await expiryOf(tx, sariInvite)).toBe(wholeMinute(newClose));
      expect(await expiryOf(tx, claimInvite)).toBe(wholeMinute(newClose));
      expect(await expiryOf(tx, ekoInvite)).toBe(oldClose.getTime());
      expect(await expiryOf(tx, formingInvite)).toBe(wholeMinute(newClose));
    });
  });

  it("keeps the old close when moving the invites fails, so both share the edit's transaction", async () => {
    await inRollback(async (tx) => {
      const { ownerId, competitionId, oldClose } = await seedCompetition(tx, {
        waitingForDateCheck: true,
      });
      const registered = await seedTeam(tx, { competitionId, status: "submitted" });
      const sariInvite = await seedInvitation(tx, {
        teamId: registered.teamId,
        invitedByUserId: registered.captainId,
        status: "pending",
        expiresAt: oldClose,
      });
      const claimInvite = await seedInvitation(tx, {
        teamId: registered.teamId,
        invitedByUserId: registered.captainId,
        status: "pending_claim",
        expiresAt: oldClose,
      });
      closeMoveState.failNext = true;

      await expect(
        moveCloseTo(tx, ownerId, competitionId, new Date(Date.now() + 18 * DAY_MS)),
      ).rejects.toThrow("the invite move failed");

      expect(await closeOf(tx, competitionId)).toBe(oldClose.getTime());
      expect(await expiryOf(tx, sariInvite)).toBe(oldClose.getTime());
      expect(await expiryOf(tx, claimInvite)).toBe(oldClose.getTime());
    });
  });

  it("moves the open invites of a paid competition's teams too when its close moves", async () => {
    await inRollback(async (tx) => {
      const { ownerId, competitionId, oldClose } = await seedCompetition(tx, {
        paid: true,
        waitingForDateCheck: true,
      });
      const registered = await seedTeam(tx, { competitionId, status: "submitted" });
      const sariInvite = await seedInvitation(tx, {
        teamId: registered.teamId,
        invitedByUserId: registered.captainId,
        status: "pending",
        expiresAt: oldClose,
      });
      const newClose = new Date(Date.now() + 18 * DAY_MS);

      await moveCloseTo(tx, ownerId, competitionId, newClose);

      expect(await closeOf(tx, competitionId)).toBe(wholeMinute(newClose));
      expect(await expiryOf(tx, sariInvite)).toBe(wholeMinute(newClose));
    });
  });

  it("leaves the open invites of another institution's competition alone when a close moves", async () => {
    await inRollback(async (tx) => {
      const first = await seedCompetition(tx, { waitingForDateCheck: true });
      const other = await seedCompetition(tx, { waitingForDateCheck: true });
      const firstTeam = await seedTeam(tx, {
        competitionId: first.competitionId,
        status: "submitted",
      });
      const otherTeam = await seedTeam(tx, {
        competitionId: other.competitionId,
        status: "submitted",
      });
      const firstInvite = await seedInvitation(tx, {
        teamId: firstTeam.teamId,
        invitedByUserId: firstTeam.captainId,
        status: "pending",
        expiresAt: first.oldClose,
      });
      const otherInvite = await seedInvitation(tx, {
        teamId: otherTeam.teamId,
        invitedByUserId: otherTeam.captainId,
        status: "pending",
        expiresAt: other.oldClose,
      });
      const newClose = new Date(Date.now() + 18 * DAY_MS);

      await moveCloseTo(tx, first.ownerId, first.competitionId, newClose);

      expect(await expiryOf(tx, firstInvite)).toBe(wholeMinute(newClose));
      expect(await expiryOf(tx, otherInvite)).toBe(other.oldClose.getTime());
      expect(await closeOf(tx, other.competitionId)).toBe(other.oldClose.getTime());
    });
  });

  it("moves the open invites of a draft competition's teams when its close moves earlier", async () => {
    await inRollback(async (tx) => {
      const { ownerId, competitionId, oldClose } = await seedCompetition(tx, { status: "draft" });
      const forming = await seedTeam(tx, { competitionId, status: "forming" });
      const pendingInvite = await seedInvitation(tx, {
        teamId: forming.teamId,
        invitedByUserId: forming.captainId,
        status: "pending",
        expiresAt: oldClose,
      });
      const claimInvite = await seedInvitation(tx, {
        teamId: forming.teamId,
        invitedByUserId: forming.captainId,
        status: "pending_claim",
        expiresAt: oldClose,
      });
      const acceptedInvite = await seedInvitation(tx, {
        teamId: forming.teamId,
        invitedByUserId: forming.captainId,
        status: "accepted",
        expiresAt: oldClose,
      });
      const earlierClose = new Date(oldClose.getTime() - 4 * DAY_MS);

      await moveCloseTo(tx, ownerId, competitionId, earlierClose);

      expect({
        close: await closeOf(tx, competitionId),
        pending: await expiryOf(tx, pendingInvite),
        claim: await expiryOf(tx, claimInvite),
        accepted: await expiryOf(tx, acceptedInvite),
      }).toEqual({
        close: wholeMinute(earlierClose),
        pending: wholeMinute(earlierClose),
        claim: wholeMinute(earlierClose),
        accepted: oldClose.getTime(),
      });
    });
  });

  it("keeps a draft's old close when moving the invites fails, so both share the edit's transaction", async () => {
    await inRollback(async (tx) => {
      const { ownerId, competitionId, oldClose } = await seedCompetition(tx, { status: "draft" });
      const forming = await seedTeam(tx, { competitionId, status: "forming" });
      const pendingInvite = await seedInvitation(tx, {
        teamId: forming.teamId,
        invitedByUserId: forming.captainId,
        status: "pending",
        expiresAt: oldClose,
      });
      closeMoveState.failNext = true;

      await expect(
        moveCloseTo(tx, ownerId, competitionId, new Date(oldClose.getTime() - 4 * DAY_MS)),
      ).rejects.toThrow("the invite move failed");

      expect({
        close: await closeOf(tx, competitionId),
        pending: await expiryOf(tx, pendingInvite),
      }).toEqual({ close: oldClose.getTime(), pending: oldClose.getTime() });
    });
  });
});
