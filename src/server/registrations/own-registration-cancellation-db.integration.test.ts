// @vitest-environment node
//
// Whether a person can cancel their own registration, beside what the cancel services of the site do
// with the same row, against real rows. Registrations and teams are made by the product's own
// services. Every test runs in a transaction that is rolled back.

import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { readOwnRegistrationCancellation } from "@/server/registrations/own-registration-cancellation";
import {
  cancelRegistration,
  createIndividualRegistration,
} from "@/server/registrations/registration-service";
import {
  cancelTeamRegistration,
  submitTeamRegistration,
} from "@/server/teams/team-registration-service";
import {
  acceptTeamInvitationForUser,
  createTeam,
  inviteTeamMember,
} from "@/server/teams/team-service";
import { skipWithoutDatabase } from "@/server/testing/database-url";
import {
  openEntrantDatabase,
  seedEntrantWorld,
  seedUser,
  type EntrantWorld,
} from "@/server/testing/entrant-host-seed";

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const spiedEnqueues = Object.fromEntries(
    Object.keys(actual)
      .filter((name) => name.startsWith("enqueue"))
      .map((name) => [name, vi.fn(async () => ({}))]),
  );
  return { ...actual, ...spiedEnqueues };
});

// after() needs the request scope of the framework.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: () => {},
}));

const { inRollback, close } = openEntrantDatabase();
afterAll(close);

const DAY_MS = 24 * 60 * 60 * 1000;

const registrationRowOf = async (tx: Database, userId: string) => {
  const [row] = await tx
    .select()
    .from(schema.competitionRegistrations)
    .where(eq(schema.competitionRegistrations.studentId, userId));
  return row!;
};

const seedSoloRegistration = async (tx: Database, world: EntrantWorld) => {
  const person = await seedUser(tx, "solo");
  const registration = await createIndividualRegistration(person.id, world.competition.id, tx);
  return { userId: person.id, registrationId: registration.id };
};

const seedTeamRegistration = async (tx: Database, world: EntrantWorld) => {
  const captain = await seedUser(tx, "captain");
  const member = await seedUser(tx, "member");
  const team = await createTeam(captain.id, world.competition.id, { name: "Tim Batal" }, tx);
  const invitation = await inviteTeamMember(
    captain.id,
    team.id,
    { invitedIdentifier: member.username },
    tx,
  );
  await acceptTeamInvitationForUser(invitation.id, member.id, tx);
  await submitTeamRegistration(captain.id, world.competition.id, team.id, tx);
  const captainRow = await registrationRowOf(tx, captain.id);
  const memberRow = await registrationRowOf(tx, member.id);
  return {
    teamId: team.id,
    captainId: captain.id,
    captainRegistrationId: captainRow.id,
    memberId: member.id,
    memberRegistrationId: memberRow.id,
  };
};

const changeCompetition = (
  tx: Database,
  world: EntrantWorld,
  values: Partial<typeof schema.competitions.$inferInsert>,
) =>
  tx
    .update(schema.competitions)
    .set(values)
    .where(eq(schema.competitions.id, world.competition.id));

const closeRegistration = (tx: Database, world: EntrantWorld) =>
  tx
    .update(schema.competitionCategories)
    .set({ registrationEndAt: new Date(Date.now() - DAY_MS) })
    .where(eq(schema.competitionCategories.competitionId, world.competition.id));

// A price on the cabang, with what an institution needs before it can take a payment.
const priceCompetition = async (tx: Database, world: EntrantWorld) => {
  const [cabang] = await tx
    .select({ id: schema.competitionCategories.id })
    .from(schema.competitionCategories)
    .where(eq(schema.competitionCategories.competitionId, world.competition.id));
  await tx
    .update(schema.competitionCategories)
    .set({ feeState: "stated" })
    .where(eq(schema.competitionCategories.id, cabang!.id));
  await tx
    .insert(schema.competitionCategoryFeeWaves)
    .values({ categoryId: cabang!.id, position: 0, amount: 75_000, endsOn: null });
  await tx.insert(schema.institutionPaymentInstructions).values({
    institutionId: world.institutionId,
    bankName: "Bank Contoh",
    accountNumber: "1234567890",
    accountHolderName: "Panitia Lomba",
  });
  await tx.insert(schema.financeFeeRules).values({
    institutionId: world.institutionId,
    currency: "IDR",
    basisPoints: 250,
    flatAmount: 0,
    effectiveFrom: new Date(Date.now() - 30 * DAY_MS),
  });
};

// Planted directly: the product writes a proof only after a real upload.
const plantProof = async (tx: Database, world: EntrantWorld, registrationId: string) => {
  const [payment] = await tx
    .select()
    .from(schema.financePayments)
    .where(eq(schema.financePayments.competitionRegistrationId, registrationId));
  await tx.insert(schema.financeManualPaymentProofs).values({
    paymentId: payment!.id,
    competitionId: world.competition.id,
    submittedByUserId: payment!.payerUserId,
    r2Key: `payment-proofs/uji/${payment!.id}`,
    originalFileName: "bukti.jpg",
    fileSizeBytes: 100,
    contentType: "image/jpeg",
  });
};

const refused = (whyNot: string) => ({ canCancel: false, until: null, whyNot });

describe.skipIf(skipWithoutDatabase)("readOwnRegistrationCancellation", () => {
  it("gives the end of the time to cancel of a solo registration and of a captain", async () => {
    await inRollback(async (tx) => {
      const world = await seedEntrantWorld(tx);
      const solo = await seedSoloRegistration(tx, world);
      const team = await seedTeamRegistration(tx, world);
      const [cabang] = await tx
        .select({ close: schema.competitionCategories.registrationEndAt })
        .from(schema.competitionCategories)
        .where(eq(schema.competitionCategories.competitionId, world.competition.id));

      const asSolo = await readOwnRegistrationCancellation(solo.userId, solo.registrationId, tx);
      const asCaptain = await readOwnRegistrationCancellation(
        team.captainId,
        team.captainRegistrationId,
        tx,
      );

      const open = { canCancel: true, until: cabang!.close, whyNot: null };
      expect(asSolo).toEqual(open);
      expect(asCaptain).toEqual(open);
    });
  });

  it("says not_registered for a cancelled row and for the row of another person", async () => {
    await inRollback(async (tx) => {
      const world = await seedEntrantWorld(tx);
      const solo = await seedSoloRegistration(tx, world);
      const other = await seedUser(tx, "other");

      const ofAnother = await readOwnRegistrationCancellation(other.id, solo.registrationId, tx);
      await cancelRegistration(solo.userId, world.competition.id, solo.registrationId, "uji", tx);
      const ofCancelled = await readOwnRegistrationCancellation(
        solo.userId,
        solo.registrationId,
        tx,
      );

      expect(ofAnother).toEqual(refused("not_registered"));
      expect(ofCancelled).toEqual(refused("not_registered"));
    });
  });

  it("says only_captain to a member of a team", async () => {
    await inRollback(async (tx) => {
      const world = await seedEntrantWorld(tx);
      const team = await seedTeamRegistration(tx, world);

      const answer = await readOwnRegistrationCancellation(
        team.memberId,
        team.memberRegistrationId,
        tx,
      );

      expect(answer).toEqual(refused("only_captain"));
    });
  });

  it("says proof_sent after a proof of transfer", async () => {
    await inRollback(async (tx) => {
      const world = await seedEntrantWorld(tx);
      await priceCompetition(tx, world);
      const solo = await seedSoloRegistration(tx, world);
      await plantProof(tx, world, solo.registrationId);

      const answer = await readOwnRegistrationCancellation(solo.userId, solo.registrationId, tx);

      expect(answer).toEqual(refused("proof_sent"));
    });
  });

  it("says not_allowed when the organizer allows no cancel", async () => {
    await inRollback(async (tx) => {
      const world = await seedEntrantWorld(tx);
      const solo = await seedSoloRegistration(tx, world);
      await changeCompetition(tx, world, { allowCancellation: false });

      const answer = await readOwnRegistrationCancellation(solo.userId, solo.registrationId, tx);

      expect(answer).toEqual(refused("not_allowed"));
    });
  });

  it("says too_late after the registration close", async () => {
    await inRollback(async (tx) => {
      const world = await seedEntrantWorld(tx);
      const solo = await seedSoloRegistration(tx, world);
      await closeRegistration(tx, world);

      const answer = await readOwnRegistrationCancellation(solo.userId, solo.registrationId, tx);

      expect(answer).toEqual(refused("too_late"));
    });
  });

  it("agrees with the cancel of the site", async () => {
    const changes = {
      nothing: async () => undefined,
      closed: async (tx: Database, world: EntrantWorld) => closeRegistration(tx, world),
      disallowed: async (tx: Database, world: EntrantWorld) =>
        changeCompetition(tx, world, { allowCancellation: false }),
    };

    for (const [name, change] of Object.entries(changes)) {
      await inRollback(async (tx) => {
        const world = await seedEntrantWorld(tx);
        const solo = await seedSoloRegistration(tx, world);
        const team = await seedTeamRegistration(tx, world);
        await change(tx, world);

        const asSolo = await readOwnRegistrationCancellation(solo.userId, solo.registrationId, tx);
        const asCaptain = await readOwnRegistrationCancellation(
          team.captainId,
          team.captainRegistrationId,
          tx,
        );
        const cancelSolo = () =>
          cancelRegistration(solo.userId, world.competition.id, solo.registrationId, "uji", tx);
        const cancelTeam = () =>
          cancelTeamRegistration(team.captainId, world.competition.id, team.teamId, "uji", tx);

        const isExpectedOpen = name === "nothing";
        expect([asSolo.canCancel, asCaptain.canCancel], name).toEqual([
          isExpectedOpen,
          isExpectedOpen,
        ]);
        if (isExpectedOpen) {
          await expect(cancelSolo()).resolves.toMatchObject({ status: "cancelled" });
          await expect(cancelTeam()).resolves.toMatchObject({ status: "forming" });
          return;
        }
        await expect(cancelSolo()).rejects.toThrow();
        await expect(cancelTeam()).rejects.toThrow();
      });
    }
  });
});
