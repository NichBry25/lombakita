// @vitest-environment node
//
// WHO A PAYMENT NOTICE IS TRUE FOR, measured on a real database.
//
// Every team, cancellation, payment, proof and verdict below is built through the real services, so
// the recipient list that the payment-outcome job reads is the list the production path produced.
// The job's processor is called directly with the enqueue module mocked, and no recipient resolver
// is mocked.

import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/server/db/schema";
import {
  competitionRegistrations,
  competitions,
  financeFeeRules,
  financeManualPaymentProofs,
  financePayments,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
  notifications,
  teamMemberships,
  teams,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";
import type { Database } from "@/server/db/client";
import type { PaymentOutcomePayload } from "@/server/async/contracts";
import { removeTeamMember } from "@/server/teams/team-service";
import {
  cancelTeamRegistration,
  submitTeamRegistration,
} from "@/server/teams/team-registration-service";
import {
  processPaymentOutcomeJob,
  type PaymentOutcomeJob,
} from "@/server/async/jobs/payment-outcome";
import { formatWib } from "@/lib/dates/date-format";
import {
  processCompetitionFreezeNoticeJob,
  type CompetitionFreezeNoticeJob,
} from "@/server/async/jobs/competition-freeze-notice";
import type { CompetitionFreezeNoticePayload } from "@/server/async/contracts";
import {
  freezeCompetition,
  liftCompetitionFreeze,
} from "@/server/competitions/competition-freeze-service";
import { createCompetitionReport } from "@/server/competitions/competition-report-service";
import {
  rejectManualPaymentProof,
  reopenManualPaymentProof,
  submitManualPaymentProof,
  verifyManualPaymentProof,
} from "@/server/finance/manual-payment-proof-service";
import { voidPaymentProofAsOps } from "@/server/finance/ops-payment-service";
import {
  PAYMENT_EXPIRY_CANCELLATION_REASON,
  resolveMemberUserIdsCancelledByExpiry,
  sweepExpiredPayments,
} from "@/server/finance/payment-expiry-service";
import { cancelCompetitionForInsufficientParticipation } from "@/server/competitions/competition-participation-service";
import {
  cancelRegistration,
  createIndividualRegistration,
} from "@/server/registrations/registration-service";
import { RegistrationError } from "@/server/registrations/registration-core";

const enqueueSpies = vi.hoisted(() => ({
  enqueueRegistrationConfirmed: vi.fn(),
  enqueueRegistrationCancelled: vi.fn(),
  enqueuePaymentProofSubmitted: vi.fn(),
  enqueuePaymentOutcome: vi.fn(),
  enqueueCompetitionCancelled: vi.fn(),
  enqueueCompetitionSearchSync: vi.fn(),
  enqueueCompetitionFreezeNotice: vi.fn(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/async/enqueue")>()),
  ...enqueueSpies,
}));

vi.mock("@/server/storage/r2.client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/storage/r2.client")>()),
  readObjectHead: async () => new Uint8Array([0xff, 0xd8, 0xff]),
  headObject: vi.fn(async () => ({
    sizeBytes: 2048,
    contentType: "image/jpeg",
    lastModified: new Date(),
  })),
  deleteObject: vi.fn(async () => undefined),
}));

const sendSpy = vi.hoisted(() => vi.fn());

vi.mock("resend", () => ({
  Resend: vi.fn().mockImplementation(() => ({ emails: { send: sendSpy } })),
}));

vi.mock("@/server/email/delivery", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/email/delivery")>()),
  resolveEmailDelivery: () => ({ apiKey: "re_test_key", from: "noreply@example.test" }),
}));

const deliveryState = vi.hoisted(() => ({ database: null as unknown }));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return {
    ...actual,
    getDb: () => (deliveryState.database ?? actual.getDb()) as ReturnType<typeof actual.getDb>,
  };
});

const emailSpies = vi.hoisted(() => ({ sendPaymentOutcomeEmail: vi.fn() }));

vi.mock("@/server/notifications/notification-email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/notifications/notification-email")>()),
  ...emailSpies,
}));

beforeEach(() => {
  for (const spy of Object.values(enqueueSpies)) {
    spy.mockReset();
    spy.mockResolvedValue({});
  }
  emailSpies.sendPaymentOutcomeEmail.mockReset();
  emailSpies.sendPaymentOutcomeEmail.mockResolvedValue(undefined);
});

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

// Each test runs in a transaction that always rolls back, so nothing it builds survives it.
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

let seq = 0;
const uniqueSuffix = (): string => `${Date.now()}-${seq++}`;

const T0 = new Date("2026-09-01T03:00:00.000Z");
const WITHDRAWN_AT = new Date("2026-09-01T04:00:00.000Z");
const REGISTERED_AGAIN_AT = new Date("2026-09-02T03:00:00.000Z");
const VERDICT_AT = new Date("2026-09-02T04:00:00.000Z");
// Between the verdict and the deadline that the verdict writes.
const VERDICT_NOTICE_AT = new Date("2026-09-02T05:00:00.000Z");
const FIRST_SWEEP_AT = new Date("2026-09-04T04:00:00.000Z");
const AFTER_FIRST_SWEEP = new Date("2026-09-04T05:00:00.000Z");
const REGISTERED_AFTER_SWEEP_AT = new Date("2026-09-05T03:00:00.000Z");
const SECOND_SWEEP_AT = new Date("2026-09-05T04:00:00.000Z");
const LATE_SWEEP_AT = new Date("2026-09-08T04:00:00.000Z");
const PARTICIPATION_DECISION_AT = new Date("2026-10-10T00:00:00.000Z");

type Seed = {
  organiserUserId: string;
  opsUserId: string;
  captainUserId: string;
  memberUserId: string;
  thirdUserId: string;
  thirdMembershipId: string;
  institutionId: string;
  competitionId: string;
  teamId: string;
};

const seedUser = async (
  tx: Tx,
  label: string,
  suffix: string,
  role?: "platform_ops" | "finance_ops",
): Promise<string> => {
  const [row] = await tx
    .insert(users)
    .values({
      email: `notice_${label}_${suffix}@example.test`,
      username: `notice_${label}_${suffix}`,
      candidateVerifiedAt: T0,
      ...(role ? { role } : {}),
    })
    .returning({ id: users.id });
  return row!.id;
};

// A priced competition with a minimum of five entries, so the participation decision can cancel it,
// and a forming team of three.
const seedTeamOfThree = async (tx: Tx, mode: "team" | "both"): Promise<Seed> => {
  const suffix = uniqueSuffix();
  const organiserUserId = await seedUser(tx, "organiser", suffix);
  const opsUserId = await seedUser(tx, "ops", suffix, "finance_ops");
  const captainUserId = await seedUser(tx, "captain", suffix);
  const memberUserId = await seedUser(tx, "member", suffix);
  const thirdUserId = await seedUser(tx, "third", suffix);

  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `notice-inst-${suffix}`,
      institutionType: "company",
      displayName: `Notice ${suffix}`,
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id });

  await tx.insert(institutionMemberships).values({
    institutionId: institution!.id,
    userId: organiserUserId,
    membershipRole: "institution_owner",
    status: "active",
  });

  await tx.insert(institutionPaymentInstructions).values({
    institutionId: institution!.id,
    bankName: "Bank Contoh",
    accountNumber: "1234567890",
    accountHolderName: "Panitia Lomba",
  });

  await tx.insert(financeFeeRules).values({
    institutionId: institution!.id,
    currency: "IDR",
    basisPoints: 250,
    flatAmount: 0,
    effectiveFrom: new Date("2026-08-01T00:00:00.000Z"),
  });

  const [competition] = await tx
    .insert(competitions)
    .values({
      institutionId: institution!.id,
      slug: `notice-comp-${suffix}`,
      title: `Notice ${suffix}`,
      status: "published",
      mode,
      minTeamSize: 2,
      maxTeamSize: 4,
      registrationStartAt: new Date("2026-08-25T00:00:00.000Z"),
      registrationEndAt: new Date("2026-10-01T00:00:00.000Z"),
      eventStartAt: new Date("2026-11-01T00:00:00.000Z"),
      minimumParticipantEntries: 5,
      allowCancellation: true,
      cancellationCutoffDays: 1,
      feeAmount: 150_000,
      feeCurrency: "IDR",
      paymentWindowDays: 3,
    })
    .returning({ id: competitions.id });
  const cabangId = await plantCabangFromCompetition(tx, competition!.id);

  const [team] = await tx
    .insert(teams)
    .values({
      competitionId: competition!.id,
      categoryId: cabangId,
      captainId: captainUserId,
      name: `Tim ${suffix}`,
      status: "forming",
    })
    .returning({ id: teams.id });

  const memberships = await tx
    .insert(teamMemberships)
    .values([
      { teamId: team!.id, userId: captainUserId, role: "captain", status: "active" },
      { teamId: team!.id, userId: memberUserId, role: "member", status: "active" },
      { teamId: team!.id, userId: thirdUserId, role: "member", status: "active" },
    ])
    .returning({ id: teamMemberships.id, userId: teamMemberships.userId });

  return {
    organiserUserId,
    opsUserId,
    captainUserId,
    memberUserId,
    thirdUserId,
    thirdMembershipId: memberships.find((row) => row.userId === thirdUserId)!.id,
    institutionId: institution!.id,
    competitionId: competition!.id,
    teamId: team!.id,
  };
};

const paymentIdAnchoredOn = async (tx: Tx, registrationId: string): Promise<string> => {
  const [payment] = await tx
    .select({ id: financePayments.id })
    .from(financePayments)
    .where(eq(financePayments.competitionRegistrationId, registrationId));
  return payment!.id;
};

const submitTeam = async (
  tx: Tx,
  seed: Seed,
  at: Date,
): Promise<{ paymentId: string; captainRegistrationId: string }> => {
  const result = await submitTeamRegistration(
    seed.captainUserId,
    seed.competitionId,
    seed.teamId,
    tx as never,
    at,
  );
  const captainRow = result.registrations.find((row) => row.studentId === seed.captainUserId);
  return {
    paymentId: await paymentIdAnchoredOn(tx, captainRow!.id),
    captainRegistrationId: captainRow!.id,
  };
};

const captainCancelsTeam = async (tx: Tx, seed: Seed, reason: string, at: Date): Promise<void> => {
  await cancelTeamRegistration(
    seed.captainUserId,
    seed.competitionId,
    seed.teamId,
    reason,
    tx as never,
    at,
  );
};

const thirdMemberLeaves = async (tx: Tx, seed: Seed): Promise<void> => {
  await removeTeamMember(seed.thirdUserId, seed.teamId, seed.thirdMembershipId, tx as never);
};

// The sequence that leaves a cancelled row behind a team that carries on: the team submits, the
// captain cancels the team registration, the third member leaves, and the team submits again.
const submitTeamThatLostItsThirdMember = async (
  tx: Tx,
  seed: Seed,
): Promise<{ paymentId: string; captainRegistrationId: string }> => {
  await submitTeam(tx, seed, T0);
  await captainCancelsTeam(tx, seed, "berubah rencana", WITHDRAWN_AT);
  await thirdMemberLeaves(tx, seed);
  return submitTeam(tx, seed, REGISTERED_AGAIN_AT);
};

const sendProof = async (
  tx: Tx,
  seed: Seed,
  paymentId: string,
  payerUserId: string,
): Promise<string> => {
  const proof = await submitManualPaymentProof(
    {
      paymentId,
      submittedByUserId: payerUserId,
      r2Key: `payment-proofs/${seed.competitionId}/${paymentId}/${randomUUID()}`,
      originalFileName: "bukti.jpg",
    },
    tx as never,
  );
  return proof.id;
};

const organiserVerifies = async (tx: Tx, seed: Seed, proofId: string): Promise<void> => {
  await verifyManualPaymentProof(
    seed.institutionId,
    seed.organiserUserId,
    proofId,
    tx as never,
    VERDICT_AT,
  );
};

const organiserRejects = async (tx: Tx, seed: Seed, proofId: string): Promise<void> => {
  await rejectManualPaymentProof(
    seed.institutionId,
    seed.organiserUserId,
    proofId,
    "nominal tidak sesuai",
    true,
    tx as never,
    VERDICT_AT,
  );
};

const opsVoids = async (tx: Tx, seed: Seed, proofId: string): Promise<void> => {
  await voidPaymentProofAsOps(
    seed.opsUserId,
    proofId,
    "bukti milik peserta lain",
    tx as never,
    VERDICT_AT,
  );
};

const enqueuedOutcome = (
  paymentId: string,
  outcome: PaymentOutcomePayload["outcome"],
): PaymentOutcomePayload => {
  const payloads = enqueueSpies.enqueuePaymentOutcome.mock.calls
    .map(([payload]) => payload as PaymentOutcomePayload)
    .filter((payload) => payload.paymentId === paymentId && payload.outcome === outcome);
  return payloads.at(-1)!;
};

const withoutRecipientList = (payload: PaymentOutcomePayload): PaymentOutcomePayload => {
  const jobQueuedBeforeTheField = { ...payload };
  delete jobQueuedBeforeTheField.recipientUserIds;
  return jobQueuedBeforeTheField;
};

// Runs the job's processor against the transaction and returns who it emailed.
const deliverNotice = async (tx: Tx, payload: PaymentOutcomePayload): Promise<string[]> => {
  emailSpies.sendPaymentOutcomeEmail.mockClear();
  deliveryState.database = tx;
  try {
    await processPaymentOutcomeJob(
      { id: "job-outcome", data: payload } as unknown as PaymentOutcomeJob,
      VERDICT_NOTICE_AT,
    );
  } finally {
    deliveryState.database = null;
  }
  return emailSpies.sendPaymentOutcomeEmail.mock.calls
    .map(([input]) => input.recipientId as string)
    .sort();
};

const inboxCount = async (tx: Tx, userId: string): Promise<number> => {
  const rows = await tx
    .select({ id: notifications.id })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.type, "payment_outcome")));
  return rows.length;
};

const sorted = (...ids: string[]): string[] => [...ids].sort();

describe.skipIf(skipWithoutDatabase)("who a team's verdict notice reaches", () => {
  it("tells a verification only to the members still in the team", async () => {
    await inRollback(async (tx) => {
      const seed = await seedTeamOfThree(tx, "team");
      const { paymentId } = await submitTeamThatLostItsThirdMember(tx, seed);
      const proofId = await sendProof(tx, seed, paymentId, seed.captainUserId);

      await organiserVerifies(tx, seed, proofId);

      const payload = enqueuedOutcome(paymentId, "verified");
      const emailed = await deliverNotice(tx, payload);
      expect({
        carried: [...payload.recipientUserIds!].sort(),
        emailed,
        leaverInbox: await inboxCount(tx, seed.thirdUserId),
      }).toEqual({
        carried: sorted(seed.captainUserId, seed.memberUserId),
        emailed: sorted(seed.captainUserId, seed.memberUserId),
        leaverInbox: 0,
      });
    });
  });

  it("links each member's verdict notice to that member's own registration row", async () => {
    await inRollback(async (tx) => {
      const seed = await seedTeamOfThree(tx, "team");
      await thirdMemberLeaves(tx, seed);
      const { paymentId } = await submitTeam(tx, seed, T0);
      const proofId = await sendProof(tx, seed, paymentId, seed.captainUserId);
      await organiserVerifies(tx, seed, proofId);

      const emailed = await deliverNotice(tx, enqueuedOutcome(paymentId, "verified"));

      const linkOf = async (userId: string) => {
        const registrations = await tx
          .select({ id: competitionRegistrations.id })
          .from(competitionRegistrations)
          .where(
            and(
              eq(competitionRegistrations.studentId, userId),
              eq(competitionRegistrations.competitionId, seed.competitionId),
            ),
          );
        const notices = await tx
          .select({ registrationId: notifications.registrationId })
          .from(notifications)
          .where(and(eq(notifications.userId, userId), eq(notifications.type, "payment_outcome")));
        return { registrations, notices };
      };
      const captain = await linkOf(seed.captainUserId);
      const member = await linkOf(seed.memberUserId);

      expect(emailed).toEqual(sorted(seed.captainUserId, seed.memberUserId));
      expect(captain.registrations).toHaveLength(1);
      expect(captain.notices).toEqual([{ registrationId: captain.registrations[0]!.id }]);
      expect(member.registrations).toHaveLength(1);
      expect(member.notices).toEqual([{ registrationId: member.registrations[0]!.id }]);
      expect(captain.registrations[0]!.id).not.toBe(member.registrations[0]!.id);
    });
  });

  it("gives a rejection reason only to the members still in the team", async () => {
    await inRollback(async (tx) => {
      const seed = await seedTeamOfThree(tx, "team");
      const { paymentId } = await submitTeamThatLostItsThirdMember(tx, seed);
      const proofId = await sendProof(tx, seed, paymentId, seed.captainUserId);

      await organiserRejects(tx, seed, proofId);

      const payload = enqueuedOutcome(paymentId, "rejected");
      const emailed = await deliverNotice(tx, payload);
      expect({
        reason: payload.rejectionReason,
        carried: [...payload.recipientUserIds!].sort(),
        emailed,
        leaverInbox: await inboxCount(tx, seed.thirdUserId),
      }).toEqual({
        reason: "nominal tidak sesuai",
        carried: sorted(seed.captainUserId, seed.memberUserId),
        emailed: sorted(seed.captainUserId, seed.memberUserId),
        leaverInbox: 0,
      });
    });
  });

  it("gives an ops void's reason only to the members still in the team", async () => {
    await inRollback(async (tx) => {
      const seed = await seedTeamOfThree(tx, "team");
      const { paymentId } = await submitTeamThatLostItsThirdMember(tx, seed);
      const proofId = await sendProof(tx, seed, paymentId, seed.captainUserId);

      await opsVoids(tx, seed, proofId);

      const payload = enqueuedOutcome(paymentId, "voided");
      const emailed = await deliverNotice(tx, payload);
      expect({
        reason: payload.rejectionReason,
        carried: [...payload.recipientUserIds!].sort(),
        emailed,
        leaverInbox: await inboxCount(tx, seed.thirdUserId),
      }).toEqual({
        reason: "bukti milik peserta lain",
        carried: sorted(seed.captainUserId, seed.memberUserId),
        emailed: sorted(seed.captainUserId, seed.memberUserId),
        leaverInbox: 0,
      });
    });
  });

  // Shows that the members active at the verdict are told after a later cancellation. The
  // carried-list branch of the job is measured by the probe on the rejection case.
  it("still tells the three members who were active at the verdict when the competition is cancelled for insufficient participation before the job runs", async () => {
    await inRollback(async (tx) => {
      const seed = await seedTeamOfThree(tx, "team");
      const { paymentId } = await submitTeam(tx, seed, T0);
      const proofId = await sendProof(tx, seed, paymentId, seed.captainUserId);
      await organiserVerifies(tx, seed, proofId);

      await cancelCompetitionForInsufficientParticipation(
        seed.organiserUserId,
        seed.competitionId,
        tx as never,
        PARTICIPATION_DECISION_AT,
      );

      const rowsAfterDecision = await tx
        .select({ status: competitionRegistrations.status })
        .from(competitionRegistrations)
        .where(eq(competitionRegistrations.teamId, seed.teamId));
      const emailed = await deliverNotice(tx, enqueuedOutcome(paymentId, "verified"));
      expect({
        statusesBeforeDelivery: rowsAfterDecision.map((row) => row.status),
        emailed,
      }).toEqual({
        statusesBeforeDelivery: ["cancelled", "cancelled", "cancelled"],
        emailed: sorted(seed.captainUserId, seed.memberUserId, seed.thirdUserId),
      });
    });
  });

  it("delivers a job queued before the recipient list existed to the whole payment group, as before", async () => {
    await inRollback(async (tx) => {
      const seed = await seedTeamOfThree(tx, "team");
      const { paymentId } = await submitTeamThatLostItsThirdMember(tx, seed);
      const proofId = await sendProof(tx, seed, paymentId, seed.captainUserId);
      await organiserVerifies(tx, seed, proofId);

      const jobQueuedBeforeTheField = withoutRecipientList(enqueuedOutcome(paymentId, "verified"));
      const emailed = await deliverNotice(tx, jobQueuedBeforeTheField);

      expect({
        hasList: "recipientUserIds" in jobQueuedBeforeTheField,
        emailed,
      }).toEqual({
        hasList: false,
        emailed: sorted(seed.captainUserId, seed.memberUserId, seed.thirdUserId),
      });
    });
  });

  it("tells nobody and sends nothing when the carried recipient list is empty", async () => {
    await inRollback(async (tx) => {
      const seed = await seedTeamOfThree(tx, "team");
      const { paymentId } = await submitTeam(tx, seed, T0);
      const proofId = await sendProof(tx, seed, paymentId, seed.captainUserId);
      await organiserVerifies(tx, seed, proofId);

      const payload = { ...enqueuedOutcome(paymentId, "verified"), recipientUserIds: [] };
      const emailed = await deliverNotice(tx, payload);

      expect({ emailed, inbox: await inboxCount(tx, seed.captainUserId) }).toEqual({
        emailed: [],
        inbox: 0,
      });
    });
  });
});

describe.skipIf(skipWithoutDatabase)("who an individual payment's verdict notice reaches", () => {
  it("tells the single payer, with or without a carried list, even after the row is cancelled", async () => {
    await inRollback(async (tx) => {
      const seed = await seedTeamOfThree(tx, "both");
      const individual = await createIndividualRegistration(
        seed.memberUserId,
        seed.competitionId,
        tx as never,
        T0,
      );
      const paymentId = await paymentIdAnchoredOn(tx, individual.id);
      const proofId = await sendProof(tx, seed, paymentId, seed.memberUserId);
      await organiserRejects(tx, seed, proofId);

      await cancelCompetitionForInsufficientParticipation(
        seed.organiserUserId,
        seed.competitionId,
        tx as never,
        PARTICIPATION_DECISION_AT,
      );

      const payload = enqueuedOutcome(paymentId, "rejected");
      expect({
        carried: payload.recipientUserIds,
        withList: await deliverNotice(tx, payload),
        withoutList: await deliverNotice(tx, withoutRecipientList(payload)),
      }).toEqual({
        carried: [seed.memberUserId],
        withList: [seed.memberUserId],
        withoutList: [seed.memberUserId],
      });
    });
  });
});

describe.skipIf(skipWithoutDatabase)("who a team's expiry notice reaches", () => {
  it("tells the second expiry only to the rows it cancelled, not to rows the first expiry cancelled", async () => {
    await inRollback(async (tx) => {
      const seed = await seedTeamOfThree(tx, "team");
      const first = await submitTeam(tx, seed, T0);
      await sweepExpiredPayments(FIRST_SWEEP_AT, tx as never);
      const firstNotice = await deliverNotice(tx, enqueuedOutcome(first.paymentId, "expired"));

      await captainCancelsTeam(tx, seed, "berubah rencana", AFTER_FIRST_SWEEP);
      await thirdMemberLeaves(tx, seed);
      const second = await submitTeam(tx, seed, REGISTERED_AFTER_SWEEP_AT);
      await sweepExpiredPayments(LATE_SWEEP_AT, tx as never);
      const secondNotice = await deliverNotice(tx, enqueuedOutcome(second.paymentId, "expired"));

      expect({ firstNotice, secondNotice, secondNoticeCount: secondNotice.length }).toEqual({
        firstNotice: sorted(seed.captainUserId, seed.memberUserId, seed.thirdUserId),
        secondNotice: sorted(seed.captainUserId, seed.memberUserId),
        secondNoticeCount: 2,
      });
    });
  });

  it("does not match a captain's team cancel typed with the expiry's reason", async () => {
    await inRollback(async (tx) => {
      const seed = await seedTeamOfThree(tx, "team");
      const first = await submitTeam(tx, seed, T0);
      await captainCancelsTeam(tx, seed, PAYMENT_EXPIRY_CANCELLATION_REASON, WITHDRAWN_AT);
      await thirdMemberLeaves(tx, seed);
      const second = await submitTeam(tx, seed, REGISTERED_AGAIN_AT);

      await sweepExpiredPayments(SECOND_SWEEP_AT, tx as never);

      const firstPaymentExpiryRecipients = await resolveMemberUserIdsCancelledByExpiry(
        first.captainRegistrationId,
        first.paymentId,
        tx as never,
      );
      const secondNotice = await deliverNotice(tx, enqueuedOutcome(second.paymentId, "expired"));
      const noticeForFirstPayment = enqueueSpies.enqueuePaymentOutcome.mock.calls.filter(
        ([payload]) => payload.paymentId === first.paymentId,
      );
      expect({
        firstPaymentExpiryRecipients,
        noticeForFirstPayment: noticeForFirstPayment.length,
        secondNotice,
      }).toEqual({
        firstPaymentExpiryRecipients: [],
        noticeForFirstPayment: 0,
        secondNotice: sorted(seed.captainUserId, seed.memberUserId),
      });
    });
  });

  it("has no recipients for a payment that has not expired", async () => {
    await inRollback(async (tx) => {
      const seed = await seedTeamOfThree(tx, "team");
      const submitted = await submitTeam(tx, seed, T0);

      const recipients = await resolveMemberUserIdsCancelledByExpiry(
        submitted.captainRegistrationId,
        submitted.paymentId,
        tx as never,
      );

      expect(recipients).toEqual([]);
    });
  });

  it("refuses a member's own cancel of a team row, so no such cancel can carry the expiry's reason", async () => {
    await inRollback(async (tx) => {
      const seed = await seedTeamOfThree(tx, "team");
      await submitTeam(tx, seed, T0);
      const [memberRow] = await tx
        .select({ id: competitionRegistrations.id })
        .from(competitionRegistrations)
        .where(
          and(
            eq(competitionRegistrations.teamId, seed.teamId),
            eq(competitionRegistrations.studentId, seed.memberUserId),
          ),
        );

      const refusal = await cancelRegistration(
        seed.memberUserId,
        seed.competitionId,
        memberRow!.id,
        PAYMENT_EXPIRY_CANCELLATION_REASON,
        tx as never,
        WITHDRAWN_AT,
      ).catch((error: unknown) => error);

      expect(refusal).toBeInstanceOf(RegistrationError);
      expect(refusal).toMatchObject({ code: "registration_team_row_use_team_flow" });
    });
  });
});

// The sentence each verdict ends on, with the time of the deadline the verdict wrote.
const NEXT_STEPS = {
  newProof: {
    id: (time: string) =>
      `Kirim bukti transfer baru sebelum ${time} WIB. Biayanya tetap sama. Jika terlewat, pendaftaran dibatalkan secara otomatis. Jika jumlah yang benar sudah ditransfer ke penyelenggara, jangan mentransfer lagi. Cukup unggah bukti yang baru.`,
    en: (time: string) =>
      `Send a new proof of transfer before ${time} WIB. The fee stays the same. If this time passes, the registration is canceled automatically. If the correct amount has already been transferred to the organizer, do not transfer it again. Just upload a new proof.`,
  },
  barred: {
    id: (time: string) =>
      `Anda tidak dapat mengirim bukti baru. Hanya tim Lombakita yang dapat memberi kesempatan lagi. Jika Anda sudah mentransfer, hubungi tim Lombakita lewat halaman Kontak sebelum ${time} WIB. Jika terlewat, pendaftaran dibatalkan secara otomatis.`,
    en: (time: string) =>
      `You cannot send a new proof. Only Lombakita staff can give you another chance. If you already made the transfer, contact Lombakita staff through the Contact page before ${time} WIB. If this time passes, the registration is canceled automatically.`,
  },
};

const resendProof = async (tx: Tx, seed: Seed, proofId: string, paymentId: string) => {
  await reopenManualPaymentProof(
    {
      proofId,
      submittedByUserId: seed.captainUserId,
      r2Key: `payment-proofs/${seed.competitionId}/${paymentId}/${randomUUID()}`,
      originalFileName: "bukti-ulang.jpg",
    },
    tx as never,
    VERDICT_AT,
  );
};

const rejectForGood = async (tx: Tx, seed: Seed, proofId: string) => {
  await rejectManualPaymentProof(
    seed.institutionId,
    seed.organiserUserId,
    proofId,
    "bukan transfer ke rekening kami",
    false,
    tx as never,
    VERDICT_AT,
  );
};

const rejectThenBar = async (tx: Tx, seed: Seed, proofId: string, paymentId: string) => {
  await organiserRejects(tx, seed, proofId);
  await resendProof(tx, seed, proofId, paymentId);
  await rejectForGood(tx, seed, proofId);
};

// The one proof filed for a payment of the seeded competition.
const liveProofOf = async (tx: Tx, seed: Seed) => {
  const [proof] = await tx
    .select({
      proofId: financeManualPaymentProofs.id,
      paymentId: financeManualPaymentProofs.paymentId,
    })
    .from(financeManualPaymentProofs)
    .where(eq(financeManualPaymentProofs.competitionId, seed.competitionId));
  return proof!;
};

const VERDICT_CASES = [
  {
    name: "a rejection that allows a new proof",
    outcome: "rejected" as const,
    step: NEXT_STEPS.newProof,
    presentStep: {
      id: {
        inbox: "Unggah bukti transfer yang baru sebelum batas waktu pembayaran.",
        email: "Unggah bukti transfer yang baru sebelum batas waktu pembayaran.",
      },
      en: {
        inbox: "Upload a new proof of transfer before the payment deadline.",
        email: "Upload a new proof of transfer before the payment deadline.",
      },
    },
    decide: (tx: Tx, seed: Seed, proofId: string) => organiserRejects(tx, seed, proofId),
  },
  {
    name: "a rejection that forbids a new proof",
    outcome: "rejected" as const,
    step: NEXT_STEPS.barred,
    presentStep: {
      id: {
        inbox: "Anda tidak dapat mengirim bukti baru. Hubungi penyelenggara sebelum batas waktu.",
        email:
          "Anda tidak dapat mengirim bukti baru. Hubungi penyelenggara sebelum batas waktu. Jika terlewat, pendaftaran dibatalkan secara otomatis.",
      },
      en: {
        inbox: "You cannot send a new proof. Contact the organizer before the deadline.",
        email:
          "You cannot send a new proof. Contact the organizer before the deadline. If it passes, the registration is canceled automatically.",
      },
    },
    decide: rejectThenBar,
  },
  {
    name: "a void",
    outcome: "voided" as const,
    step: NEXT_STEPS.newProof,
    presentStep: {
      id: {
        inbox:
          "Selama pendaftaran Anda masih aktif, Anda punya waktu paling sedikit 24 jam untuk mengirim bukti transfer baru.",
        email:
          "Selama pendaftaran Anda masih aktif, Anda punya waktu paling sedikit 24 jam untuk mengirim bukti transfer baru.",
      },
      en: {
        inbox:
          "As long as your registration is active, you have at least 24 hours to send a new proof of transfer.",
        email:
          "As long as your registration is active, you have at least 24 hours to send a new proof of transfer.",
      },
    },
    decide: (tx: Tx, seed: Seed, proofId: string) => opsVoids(tx, seed, proofId),
  },
];

type Decide = (tx: Tx, seed: Seed, proofId: string, paymentId: string) => Promise<void>;
type BeforeDecision = (tx: Tx, seed: Seed, captainRegistrationId: string) => Promise<void>;

describe.skipIf(skipWithoutDatabase)("what a verdict's notice says about the next step", () => {
  // The captain reads English and the member Indonesian, so one job words both.
  const decideFor = async (tx: Tx, decide: Decide, beforeDecision?: BeforeDecision) => {
    const seed = await seedTeamOfThree(tx, "team");
    await tx.update(users).set({ language: "en" }).where(eq(users.id, seed.captainUserId));
    await tx.update(users).set({ language: "id" }).where(eq(users.id, seed.memberUserId));
    const { paymentId, captainRegistrationId } = await submitTeam(tx, seed, T0);
    const proofId = await sendProof(tx, seed, paymentId, seed.captainUserId);
    await beforeDecision?.(tx, seed, captainRegistrationId);
    await decide(tx, seed, proofId, paymentId);
    const [payment] = await tx
      .select({ dueAt: financePayments.dueAt })
      .from(financePayments)
      .where(eq(financePayments.id, paymentId));
    const readers = [
      { userId: seed.captainUserId, language: "en" as const },
      { userId: seed.memberUserId, language: "id" as const },
    ];
    return { paymentId, dueAt: payment!.dueAt!, readers };
  };

  // Words the job with the real email function, and returns each reader's inbox body and email.
  const wordedNotices = async (
    tx: Tx,
    payload: PaymentOutcomePayload,
    userId: string,
  ): Promise<{ inbox: string; emailLines: string[] }> => {
    const actual = await vi.importActual<
      typeof import("@/server/notifications/notification-email")
    >("@/server/notifications/notification-email");
    sendSpy.mockReset();
    sendSpy.mockResolvedValue({ error: null });
    emailSpies.sendPaymentOutcomeEmail.mockImplementation(actual.sendPaymentOutcomeEmail);
    await tx.delete(notifications);
    await deliverNotice(tx, payload);
    const [notice] = await tx
      .select({ body: notifications.body })
      .from(notifications)
      .where(eq(notifications.userId, userId));
    const [account] = await tx
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, userId));
    const [sent] = sendSpy.mock.calls
      .map(([email]) => email as { to: string; text: string })
      .filter((email) => email.to === account!.email);
    return { inbox: notice!.body, emailLines: sent!.text.split("\n") };
  };

  it.each(VERDICT_CASES)(
    "names the new deadline of $name in the inbox and the email, in both languages",
    async ({ outcome, step, decide }) => {
      await inRollback(async (tx) => {
        const { paymentId, dueAt, readers } = await decideFor(tx, decide);
        const payload = enqueuedOutcome(paymentId, outcome);
        expect(payload.newDeadline).toBe(dueAt.toISOString());

        for (const { userId, language } of readers) {
          const { inbox, emailLines } = await wordedNotices(tx, payload, userId);
          const sentence = step[language](formatWib(dueAt, "longDateTime", language));
          expect(inbox.endsWith(sentence), inbox).toBe(true);
          expect(emailLines).toContain(sentence);
        }
      });
    },
  );

  it.each(VERDICT_CASES)(
    "shows the present sentences for $name when its job holds no deadline",
    async ({ outcome, presentStep, decide }) => {
      await inRollback(async (tx) => {
        const { paymentId, readers } = await decideFor(tx, decide);
        const jobWithoutTheField = { ...enqueuedOutcome(paymentId, outcome) };
        delete jobWithoutTheField.newDeadline;

        for (const { userId, language } of readers) {
          const { inbox, emailLines } = await wordedNotices(tx, jobWithoutTheField, userId);
          const sentences = presentStep[language];
          expect(inbox.endsWith(sentences.inbox), inbox).toBe(true);
          expect(emailLines).toContain(sentences.email);
        }
      });
    },
  );

  const rejectAllowing: Decide = (tx, seed, proofId) => organiserRejects(tx, seed, proofId);

  const rejectAndResend: BeforeDecision = async (tx, seed) => {
    const { proofId, paymentId } = await liveProofOf(tx, seed);
    await organiserRejects(tx, seed, proofId);
    await resendProof(tx, seed, proofId, paymentId);
  };

  const freezeBeforeDecision: BeforeDecision = async (tx, seed) => {
    await freezeOnReport(tx, seed, WITHDRAWN_AT);
  };

  const resendThenFreeze: BeforeDecision = async (tx, seed, registrationId) => {
    await rejectAndResend(tx, seed, registrationId);
    await freezeBeforeDecision(tx, seed, registrationId);
  };

  const FROZEN_STEPS = {
    later: {
      id: "Lomba ini sedang diperiksa staf Lombakita, sehingga bukti baru belum dapat dikirim. Jangan transfer dulu. Biayanya tetap sama. Setelah pemeriksaan selesai, lihat batas waktunya di halaman pendaftaran Anda.",
      en: "Lombakita staff are checking this competition, so no new proof can be sent yet. Do not transfer money for now. The fee stays the same. When the check is finished, see the deadline on your registration page.",
    },
    contact: {
      id: "Anda tidak dapat mengirim bukti baru. Hanya tim Lombakita yang dapat memberi kesempatan lagi. Jika Anda sudah mentransfer, hubungi tim Lombakita lewat halaman Kontak.",
      en: "You cannot send a new proof. Only Lombakita staff can give you another chance. If you already made the transfer, contact Lombakita staff through the Contact page.",
    },
  };

  it.each([
    {
      name: "a rejection",
      outcome: "rejected" as const,
      decide: rejectAllowing,
      beforeDecision: freezeBeforeDecision,
      kind: "later",
    },
    {
      name: "a rejection for good",
      outcome: "rejected" as const,
      decide: rejectForGood,
      beforeDecision: resendThenFreeze,
      kind: "contact",
    },
    {
      name: "a void",
      outcome: "voided" as const,
      decide: (tx: Tx, seed: Seed, proofId: string) => opsVoids(tx, seed, proofId),
      beforeDecision: freezeBeforeDecision,
      kind: "later",
    },
  ])(
    "names no time for $name while the competition is frozen",
    async ({ outcome, decide, beforeDecision, kind }) => {
      await inRollback(async (tx) => {
        const { paymentId, readers } = await decideFor(tx, decide, beforeDecision);
        const payload = enqueuedOutcome(paymentId, outcome);
        expect(payload.competitionFrozen).toBe(true);

        for (const { userId, language } of readers) {
          const { inbox, emailLines } = await wordedNotices(tx, payload, userId);
          const sentence = FROZEN_STEPS[kind as keyof typeof FROZEN_STEPS][language];
          expect(inbox.endsWith(sentence), inbox).toBe(true);
          expect(emailLines).toContain(sentence);
          expect(inbox).not.toContain("WIB");
        }
      });
    },
  );

  const PASSED_STEPS = {
    later: {
      id: "Batas waktu untuk mengirim bukti baru sudah lewat. Jika belum ada bukti baru, pendaftaran dibatalkan secara otomatis. Jika Anda sudah mentransfer, hubungi penyelenggara.",
      en: "The time to send a new proof has passed. If no new proof has been sent, the registration is canceled automatically. If you already made the transfer, contact the organizer.",
    },
    contact: {
      id: "Anda tidak dapat mengirim bukti baru. Batas waktunya sudah lewat, sehingga pendaftaran dibatalkan secara otomatis. Jika Anda sudah mentransfer, hubungi penyelenggara.",
      en: "You cannot send a new proof. The deadline has passed, so the registration is canceled automatically. If you already made the transfer, contact the organizer.",
    },
  };

  // Planted: the close of registration and the event start are moved to before the verdict, which
  // is where the deadline then stops.
  const startEventBeforeDecision: BeforeDecision = async (tx, seed) => {
    await tx
      .update(competitions)
      .set({ registrationEndAt: T0, eventStartAt: WITHDRAWN_AT })
      .where(eq(competitions.id, seed.competitionId));
  };

  const resendThenStartEvent: BeforeDecision = async (tx, seed, registrationId) => {
    await rejectAndResend(tx, seed, registrationId);
    await startEventBeforeDecision(tx, seed, registrationId);
  };

  it.each([
    {
      name: "a rejection",
      decide: rejectAllowing,
      beforeDecision: startEventBeforeDecision,
      kind: "later" as const,
    },
    {
      name: "a rejection for good",
      decide: rejectForGood,
      beforeDecision: resendThenStartEvent,
      kind: "contact" as const,
    },
  ])("says that the time is over for $name after the event start", async (testCase) => {
    const { decide, beforeDecision, kind } = testCase;
    await inRollback(async (tx) => {
      const { paymentId, readers } = await decideFor(tx, decide, beforeDecision);
      const payload = enqueuedOutcome(paymentId, "rejected");

      for (const { userId, language } of readers) {
        const { inbox, emailLines } = await wordedNotices(tx, payload, userId);
        const sentence = PASSED_STEPS[kind][language];
        expect(inbox.endsWith(sentence), inbox).toBe(true);
        expect(emailLines).toContain(sentence);
      }
    });
  });

  // Planted: the team's payment sits on the captain's row, and no service cancels that row alone
  // while a proof waits.
  const cancelPaymentRowBeforeDecision: BeforeDecision = async (tx, _seed, registrationId) => {
    await tx
      .update(competitionRegistrations)
      .set({ status: "cancelled" })
      .where(eq(competitionRegistrations.id, registrationId));
  };

  const REJECTION_WITHOUT_A_STEP = {
    id: {
      inbox: "Penyelenggara menolak bukti transfer Anda. Alasan: nominal tidak sesuai.",
      opening: /^Bukti transfer Anda untuk .+ ditolak oleh penyelenggara\.$/,
      reason: "Alasan: nominal tidak sesuai.",
      registrations: /^Buka pendaftaran Anda di .+\.$/,
    },
    en: {
      inbox:
        "The organizer rejected the proof of transfer for your registration. Reason: nominal tidak sesuai.",
      opening: /^The organizer rejected the proof of transfer for your registration in .+\.$/,
      reason: "Reason: nominal tidak sesuai.",
      registrations: /^Open your registrations at .+\.$/,
    },
  };

  it.each(["id", "en"] as const)(
    "names no next step for a rejection on a canceled registration, in %s",
    async (language) => {
      await inRollback(async (tx) => {
        const { paymentId, readers } = await decideFor(
          tx,
          rejectAllowing,
          cancelPaymentRowBeforeDecision,
        );
        const payload = enqueuedOutcome(paymentId, "rejected");
        expect(payload.newDeadline).toBeNull();
        const { userId } = readers[1]!;
        await tx.update(users).set({ language }).where(eq(users.id, userId));

        const { inbox, emailLines } = await wordedNotices(tx, payload, userId);

        const expected = REJECTION_WITHOUT_A_STEP[language];
        expect(inbox).toBe(expected.inbox);
        expect(emailLines.slice(0, -1)).toEqual([
          expect.stringMatching(expected.opening),
          "",
          expected.reason,
          "",
        ]);
        expect(emailLines.at(-1)).toMatch(expected.registrations);
      });
    },
  );
});

const freezeOnReport = async (tx: Tx, seed: Seed, at: Date): Promise<string> => {
  const suffix = uniqueSuffix();
  const staffUserId = await seedUser(tx, "staff", suffix, "platform_ops");
  const reporterUserId = await seedUser(tx, "reporter", suffix);
  const report = await createCompetitionReport(
    reporterUserId,
    seed.competitionId,
    { reason: "penipuan", note: "Panitia minta transfer ke rekening pribadi" },
    tx as never,
  );
  await freezeCompetition(
    staffUserId,
    seed.competitionId,
    { reportIds: [report.id], guidelineItem: "tanpa-kata-sandi", note: "Perlu diperiksa." },
    tx as never,
    at,
  );
  return staffUserId;
};

// The event of the seeded competition starts on 1 November.
const LIFTED_AFTER_EVENT_START_AT = new Date("2026-11-02T03:00:00.000Z");
const LIFTED_BEFORE_DEADLINE_AT = new Date("2026-09-02T03:00:00.000Z");

const PASSED_AT_LIFT = {
  id: (title: string) =>
    `"${title}" selesai diperiksa. Batas waktu pembayaran sudah lewat, sehingga pendaftaran yang pembayarannya belum diverifikasi akan dibatalkan secara otomatis. Jika Anda sudah melakukan transfer, hubungi penyelenggara.`,
  en: (title: string) =>
    `The check of "${title}" is finished. A payment deadline has passed, so the registration whose payment is not verified will be canceled automatically. If you already made the transfer, contact the organizer.`,
};
const SAVED_AT_LIFT = {
  id: (title: string) => `"${title}" selesai diperiksa. Pendaftaran Anda tetap tersimpan.`,
  en: (title: string) =>
    `The check of "${title}" is finished. Your registration or team stays saved.`,
};
const RUNNING_AT_LIFT = {
  id: (title: string, time: string) =>
    `${SAVED_AT_LIFT.id(title)} Anda bisa melanjutkan pembayaran sampai ${time} WIB.`,
  en: (title: string, time: string) =>
    `${SAVED_AT_LIFT.en(title)} You can continue your payment until ${time} WIB.`,
};

describe.skipIf(skipWithoutDatabase)("what the notice of a lift says about a deadline", () => {
  // Runs the participants job of a lift, and returns the inbox body and the email of one person.
  const liftAndDeliver = async (tx: Tx, seed: Seed, staffUserId: string, liftedAt: Date) => {
    await liftCompetitionFreeze(
      staffUserId,
      seed.competitionId,
      { note: "Tidak terbukti." },
      tx as never,
      liftedAt,
    );
    const payload = enqueueSpies.enqueueCompetitionFreezeNotice.mock.calls
      .map(([queued]) => queued as CompetitionFreezeNoticePayload)
      .find((queued) => queued.kind === "lifted" && queued.audience === "participants")!;
    sendSpy.mockReset();
    sendSpy.mockResolvedValue({ error: null });
    await tx.delete(notifications);
    deliveryState.database = tx;
    try {
      await processCompetitionFreezeNoticeJob(
        { id: "job-lift", data: payload } as unknown as CompetitionFreezeNoticeJob,
        liftedAt,
      );
    } finally {
      deliveryState.database = null;
    }
    return payload;
  };

  const readLiftNotice = async (tx: Tx, userId: string) => {
    const [notice] = await tx
      .select({ body: notifications.body })
      .from(notifications)
      .where(eq(notifications.userId, userId));
    const [account] = await tx
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, userId));
    const [sent] = sendSpy.mock.calls
      .map(([email]) => email as { to: string; text: string })
      .filter((email) => email.to === account!.email);
    return { inbox: notice!.body, emailLines: sent!.text.split("\n") };
  };

  const titleOf = async (tx: Tx, seed: Seed): Promise<string> => {
    const [competition] = await tx
      .select({ title: competitions.title })
      .from(competitions)
      .where(eq(competitions.id, seed.competitionId));
    return competition!.title;
  };

  const seedSolo = async (tx: Tx, seed: Seed, language: "id" | "en") => {
    const userId = await seedUser(tx, "solo", uniqueSuffix());
    await tx.update(users).set({ language }).where(eq(users.id, userId));
    const registration = await createIndividualRegistration(
      userId,
      seed.competitionId,
      tx as never,
      T0,
    );
    const paymentId = await paymentIdAnchoredOn(tx, registration.id);
    return { userId, paymentId };
  };

  // A submitted team of three, whose captain reads English and whose members read Indonesian.
  const seedSubmittedTeam = async (tx: Tx) => {
    const seed = await seedTeamOfThree(tx, "both");
    await tx.update(users).set({ language: "en" }).where(eq(users.id, seed.captainUserId));
    const { paymentId } = await submitTeam(tx, seed, T0);
    const members = [
      { userId: seed.captainUserId, language: "en" as const },
      { userId: seed.memberUserId, language: "id" as const },
      { userId: seed.thirdUserId, language: "id" as const },
    ];
    return { seed, paymentId, members };
  };

  it("tells every member of a team that the deadline passed, when the event started during the freeze", async () => {
    await inRollback(async (tx) => {
      const { seed, members } = await seedSubmittedTeam(tx);
      const staffUserId = await freezeOnReport(tx, seed, WITHDRAWN_AT);

      const payload = await liftAndDeliver(tx, seed, staffUserId, LIFTED_AFTER_EVENT_START_AT);

      expect(payload.dateCheckRequired).toBe(false);
      const title = await titleOf(tx, seed);
      for (const { userId, language } of members) {
        const { inbox, emailLines } = await readLiftNotice(tx, userId);
        expect(inbox).toBe(PASSED_AT_LIFT[language](title));
        expect(emailLines).toContain(PASSED_AT_LIFT[language](title));
      }
    });
  });

  it("tells each solo payer what is true for their payment, in both languages", async () => {
    await inRollback(async (tx) => {
      const seed = await seedTeamOfThree(tx, "both");
      const people = [];
      for (const language of ["id", "en"] as const) {
        const withoutProof = await seedSolo(tx, seed, language);
        const waiting = await seedSolo(tx, seed, language);
        await sendProof(tx, seed, waiting.paymentId, waiting.userId);
        const verified = await seedSolo(tx, seed, language);
        const proofId = await sendProof(tx, seed, verified.paymentId, verified.userId);
        await organiserVerifies(tx, seed, proofId);
        people.push({ language, withoutProof, waiting, verified });
      }
      // The members of the seeded team have submitted nothing, so no payment concerns them.
      await tx.update(users).set({ language: "en" }).where(eq(users.id, seed.memberUserId));
      const staffUserId = await freezeOnReport(tx, seed, new Date("2026-09-02T10:00:00.000Z"));

      await liftAndDeliver(tx, seed, staffUserId, LIFTED_AFTER_EVENT_START_AT);

      const title = await titleOf(tx, seed);
      for (const { language, withoutProof, waiting, verified } of people) {
        expect((await readLiftNotice(tx, withoutProof.userId)).inbox).toBe(
          PASSED_AT_LIFT[language](title),
        );
        expect((await readLiftNotice(tx, waiting.userId)).inbox).toBe(
          SAVED_AT_LIFT[language](title),
        );
        expect((await readLiftNotice(tx, verified.userId)).inbox).toBe(
          SAVED_AT_LIFT[language](title),
        );
      }
      expect((await readLiftNotice(tx, seed.memberUserId)).inbox).toBe(SAVED_AT_LIFT.en(title));
      expect((await readLiftNotice(tx, seed.thirdUserId)).inbox).toBe(SAVED_AT_LIFT.id(title));
    });
  });

  // Before every deadline that a verdict at VERDICT_AT writes.
  const FROZEN_AT = new Date("2026-09-02T10:00:00.000Z");
  const LIFTED_AT = new Date("2026-09-02T12:00:00.000Z");

  // A solo payer whose first proof the organizer has not decided yet.
  const seedSoloWithProof = async (tx: Tx, language: "id" | "en") => {
    const seed = await seedTeamOfThree(tx, "both");
    const { userId, paymentId } = await seedSolo(tx, seed, language);
    const proofId = await sendProof(tx, seed, paymentId, userId);
    return { seed, userId, paymentId, proofId };
  };

  type SoloWithProof = Awaited<ReturnType<typeof seedSoloWithProof>>;

  // The first rejection cannot forbid a new proof, so the second one does.
  const rejectTwiceAndBar = async (tx: Tx, solo: SoloWithProof): Promise<void> => {
    const { seed, userId, paymentId, proofId } = solo;
    await organiserRejects(tx, seed, proofId);
    await reopenManualPaymentProof(
      {
        proofId,
        submittedByUserId: userId,
        r2Key: `payment-proofs/${seed.competitionId}/${paymentId}/${randomUUID()}`,
        originalFileName: "bukti-ulang.jpg",
      },
      tx as never,
      VERDICT_AT,
    );
    await rejectManualPaymentProof(
      seed.institutionId,
      seed.organiserUserId,
      proofId,
      "bukan transfer ke kami",
      false,
      tx as never,
      VERDICT_AT,
    );
  };

  const freezeThenReadLiftNotice = async (tx: Tx, solo: SoloWithProof) => {
    const staffUserId = await freezeOnReport(tx, solo.seed, FROZEN_AT);
    await liftAndDeliver(tx, solo.seed, staffUserId, LIFTED_AT);
    return readLiftNotice(tx, solo.userId);
  };

  const deadlineOf = async (tx: Tx, paymentId: string, language: "id" | "en") => {
    const [payment] = await tx
      .select({ dueAt: financePayments.dueAt })
      .from(financePayments)
      .where(eq(financePayments.id, paymentId));
    return formatWib(payment!.dueAt!, "longDateTime", language);
  };

  const SEND_AGAIN_AT_LIFT = {
    id: (title: string, time: string) =>
      `${SAVED_AT_LIFT.id(title)} Kirim bukti transfer baru sebelum ${time} WIB. Biayanya tetap sama. Jika terlewat, pendaftaran dibatalkan secara otomatis. Jika jumlah yang benar sudah ditransfer ke penyelenggara, jangan mentransfer lagi. Cukup unggah bukti yang baru.`,
    en: (title: string, time: string) =>
      `${SAVED_AT_LIFT.en(title)} Send a new proof of transfer before ${time} WIB. The fee stays the same. If this time passes, the registration is canceled automatically. If the correct amount has already been transferred to the organizer, do not transfer it again. Just upload a new proof.`,
  };
  const BARRED_AT_LIFT = {
    id: (title: string, time: string) =>
      `${SAVED_AT_LIFT.id(title)} Anda tidak dapat mengirim bukti baru. Hanya tim Lombakita yang dapat memberi kesempatan lagi. Jika Anda sudah mentransfer, hubungi tim Lombakita lewat halaman Kontak sebelum ${time} WIB. Jika terlewat, pendaftaran dibatalkan secara otomatis.`,
    en: (title: string, time: string) =>
      `${SAVED_AT_LIFT.en(title)} You cannot send a new proof. Only Lombakita staff can give you another chance. If you already made the transfer, contact Lombakita staff through the Contact page before ${time} WIB. If this time passes, the registration is canceled automatically.`,
  };

  const CLOSED_PROOFS = [
    {
      name: "a rejected proof that may be sent again",
      close: (tx: Tx, solo: SoloWithProof) => organiserRejects(tx, solo.seed, solo.proofId),
      expected: SEND_AGAIN_AT_LIFT,
    },
    {
      name: "a rejected proof that may not be sent again",
      close: rejectTwiceAndBar,
      expected: BARRED_AT_LIFT,
    },
    {
      name: "a voided proof that was barred before",
      close: async (tx: Tx, solo: SoloWithProof) => {
        await rejectTwiceAndBar(tx, solo);
        await opsVoids(tx, solo.seed, solo.proofId);
      },
      expected: SEND_AGAIN_AT_LIFT,
    },
  ];

  describe.each(["id", "en"] as const)("a payer with a deadline ahead, in %s", (language) => {
    it.each(CLOSED_PROOFS)("is told what is open for $name", async ({ close, expected }) => {
      await inRollback(async (tx) => {
        const solo = await seedSoloWithProof(tx, language);
        await close(tx, solo);

        const { inbox, emailLines } = await freezeThenReadLiftNotice(tx, solo);

        const title = await titleOf(tx, solo.seed);
        const time = await deadlineOf(tx, solo.paymentId, language);
        expect(inbox).toBe(expected[language](title, time));
        expect(emailLines).toContain(expected[language](title, time));
      });
    });

    it("is told no time while the proof waits for a decision", async () => {
      await inRollback(async (tx) => {
        const solo = await seedSoloWithProof(tx, language);

        const { inbox, emailLines } = await freezeThenReadLiftNotice(tx, solo);

        const title = await titleOf(tx, solo.seed);
        expect(inbox).toBe(SAVED_AT_LIFT[language](title));
        expect(emailLines).toContain(SAVED_AT_LIFT[language](title));
      });
    });
  });

  // The canceled registration keeps its unsettled payment, and the person is told of the lift for
  // their second registration, whose payment is verified.
  it.each([
    ["is still ahead", LIFTED_AT],
    ["is over", LIFTED_AFTER_EVENT_START_AT],
  ])(
    "reads no time and no passed deadline for a canceled registration whose deadline %s",
    async (_name, liftedAt) => {
      await inRollback(async (tx) => {
        const seed = await seedTeamOfThree(tx, "both");
        const userId = await seedUser(tx, "solo", uniqueSuffix());
        const first = await createIndividualRegistration(
          userId,
          seed.competitionId,
          tx as never,
          T0,
        );
        await cancelRegistration(
          userId,
          seed.competitionId,
          first.id,
          "berubah rencana",
          tx as never,
          WITHDRAWN_AT,
        );
        const second = await createIndividualRegistration(
          userId,
          seed.competitionId,
          tx as never,
          REGISTERED_AGAIN_AT,
        );
        const paymentId = await paymentIdAnchoredOn(tx, second.id);
        const proofId = await sendProof(tx, seed, paymentId, userId);
        await organiserVerifies(tx, seed, proofId);
        const staffUserId = await freezeOnReport(tx, seed, FROZEN_AT);

        await liftAndDeliver(tx, seed, staffUserId, liftedAt);

        const title = await titleOf(tx, seed);
        expect((await readLiftNotice(tx, userId)).inbox).toBe(SAVED_AT_LIFT.id(title));
      });
    },
  );

  it("names the hour of a running deadline to every member of a team", async () => {
    await inRollback(async (tx) => {
      const { seed, paymentId, members } = await seedSubmittedTeam(tx);
      const staffUserId = await freezeOnReport(tx, seed, WITHDRAWN_AT);

      await liftAndDeliver(tx, seed, staffUserId, LIFTED_BEFORE_DEADLINE_AT);

      const [payment] = await tx
        .select({ dueAt: financePayments.dueAt })
        .from(financePayments)
        .where(eq(financePayments.id, paymentId));
      const title = await titleOf(tx, seed);
      for (const { userId, language } of members) {
        const time = formatWib(payment!.dueAt!, "longDateTime", language);
        const { inbox, emailLines } = await readLiftNotice(tx, userId);
        expect(inbox).toBe(RUNNING_AT_LIFT[language](title, time));
        expect(emailLines).toContain(RUNNING_AT_LIFT[language](title, time));
      }
    });
  });
});
