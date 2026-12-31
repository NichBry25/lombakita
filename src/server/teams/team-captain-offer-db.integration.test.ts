// @vitest-environment node
//
// THE CAPTAIN HAND-OVER AND THE TEAM'S ONE PAYMENT, AGAINST A REAL DATABASE.
//
// Two kinds of test live here. The first group runs inside one transaction that is always rolled
// back, through the production team, registration, removal and payment paths. The second group
// (T9b) COMMITS, because two connections cannot contend over rows one of them cannot see, and
// deletes what it wrote by marker.

import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/server/db/schema";
import {
  competitionDocumentRequestFiles,
  competitionDocumentRequests,
  competitionParticipantRemovals,
  competitionRegistrations,
  competitionRequiredDocuments,
  competitions,
  financeFeeRules,
  financeManualPaymentProofAttempts,
  financeManualPaymentProofs,
  financePayments,
  institutionPaymentInstructions,
  institutions,
  notifications,
  teamCaptainOffers,
  teamMemberships,
  teams,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import {
  copyCompetitionSettingsToCabang,
  plantCabangFromCompetition,
} from "@/server/testing/hosted-cabang-seed";
import type { Database } from "@/server/db/client";
import { TeamError } from "@/server/teams/team-core";
import { disbandTeam, inviteTeamMember, removeTeamMember } from "@/server/teams/team-service";
import {
  cancelTeamRegistration,
  submitTeamRegistration,
} from "@/server/teams/team-registration-service";
import {
  acceptCaptainOffer,
  declineCaptainOffer,
  offerCaptainRole,
  withdrawCaptainOffer,
} from "@/server/teams/team-captain-offer-service";
import { removeParticipant } from "@/server/participants/participant-removal-service";
import { ParticipantRemovalError } from "@/server/participants/participant-removal-core";
import {
  ManualProofError,
  generateManualProofUploadUrl,
  rejectManualPaymentProof,
  reopenManualPaymentProof,
  submitManualPaymentProof,
} from "@/server/finance/manual-payment-proof-service";
import { voidPaymentProofAsOps } from "@/server/finance/ops-payment-service";
import { loadCompetitionPaymentGroupUserIds } from "@/server/finance/paid-registration";
import { processTeamCaptainOfferAnsweredJob } from "@/server/async/jobs/team-captain-offer-answered";
import { processTeamCaptainOfferReceivedJob } from "@/server/async/jobs/team-captain-offer-received";
import { processTeamCaptainChangedJob } from "@/server/async/jobs/team-captain-changed";
import { processCompetitionCancelledJob } from "@/server/async/jobs/competition-cancelled";
import { processCompetitionFreezeNoticeJob } from "@/server/async/jobs/competition-freeze-notice";
import { INSTITUTION_CANCELLATION_REASON } from "@/server/competitions/competition-lifecycle";
import { POST as recordProofRoute } from "@/app/api/v1/competitions/[competitionId]/registrations/[registrationId]/payment/proof/route";
import { POST as uploadAddressRoute } from "@/app/api/v1/competitions/[competitionId]/registrations/[registrationId]/payment/upload-url/route";
import { refusalMessage } from "@/components/finance/candidate-payment-panel";
import { SESSION_USER_HEADER } from "@/lib/session/session-fetch";

const routeSession = vi.hoisted(() => ({ userId: "" }));

vi.mock("@/server/auth/session", () => ({
  requireSessionRole: async () => ({ user: { id: routeSession.userId, role: "candidate" } }),
}));

const enqueueSpies = vi.hoisted(() => ({
  enqueueRegistrationConfirmed: vi.fn(),
  enqueueRegistrationCancelled: vi.fn(),
  enqueuePaymentProofSubmitted: vi.fn(),
  enqueuePaymentOutcome: vi.fn(),
  enqueueTeamInvitationDispatch: vi.fn(),
  enqueueRegistrationDocumentRequested: vi.fn(),
  enqueueRegistrationDocumentsRequested: vi.fn(),
  enqueueParticipantRemoved: vi.fn(),
  enqueueParticipantRemovalUndone: vi.fn(),
  enqueueTeamCaptainChanged: vi.fn(),
  enqueueTeamCaptainOfferReceived: vi.fn(),
  enqueueTeamCaptainOfferAnswered: vi.fn(),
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
  isR2Available: () => true,
  generatePresignedPutUrl: vi.fn(async () => "https://storage.example.test/put"),
}));

const deliveryState = vi.hoisted(() => ({ database: null as unknown }));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return {
    ...actual,
    getDb: () => (deliveryState.database ?? actual.getDb()) as ReturnType<typeof actual.getDb>,
  };
});

const emailSpies = vi.hoisted(() => ({
  sendParticipantRemovalNoticeEmail: vi.fn(),
  sendCompetitionCancelledEmail: vi.fn(),
  sendCompetitionFreezeNoticeEmail: vi.fn(),
}));

vi.mock("@/server/participants/participant-removal-notices", () => ({
  sendParticipantRemovalNoticeEmail: emailSpies.sendParticipantRemovalNoticeEmail,
}));

vi.mock("@/server/notifications/notification-email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/notifications/notification-email")>()),
  sendCompetitionCancelledEmail: emailSpies.sendCompetitionCancelledEmail,
  sendCompetitionFreezeNoticeEmail: emailSpies.sendCompetitionFreezeNoticeEmail,
}));

beforeEach(() => {
  for (const spy of [...Object.values(enqueueSpies), ...Object.values(emailSpies)]) {
    spy.mockReset();
    spy.mockResolvedValue({});
  }
});

const DATABASE_URL = TEST_DATABASE_URL;
const client = DATABASE_URL ? postgres(DATABASE_URL, { max: 1 }) : null;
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

let seq = 0;
const uniqueSuffix = (): string => `${Date.now()}-${seq++}`;

const DAY_MS = 24 * 60 * 60 * 1000;
const FEE_RULE_FROM = new Date("2026-01-01T00:00:00.000Z");
const REASON = "Melanggar ketentuan lomba";

type World = {
  organiserId: string;
  captainId: string;
  memberBId: string;
  memberCId: string;
  institutionId: string;
  competitionId: string;
  teamId: string;
  names: { A: string; B: string; C: string };
  teamName: string;
};

type SeedOptions = {
  paid: boolean;
  submit: boolean;
  withDocument?: boolean;
  marker?: string;
};

type Writer = Tx | NonNullable<typeof db>;

const seedUser = async (tx: Writer, marker: string, label: string, suffix: string) => {
  const username = `${marker}_${label}_${suffix}`;
  const [row] = await tx
    .insert(users)
    .values({
      email: `${username}@example.test`,
      username,
      candidateVerifiedAt: FEE_RULE_FROM,
    })
    .returning({ id: users.id });
  return { id: row!.id, username };
};

// The team is seeded as a forming team of three and, when asked, registered through the
// production registration path, which also creates the payment of a priced competition.
const seedWorld = async (tx: Writer, options: SeedOptions): Promise<World> => {
  const marker = options.marker ?? "capoffer";
  const suffix = uniqueSuffix();
  const organiser = await seedUser(tx, marker, "org", suffix);
  const a = await seedUser(tx, marker, "a", suffix);
  const b = await seedUser(tx, marker, "b", suffix);
  const c = await seedUser(tx, marker, "c", suffix);
  const now = Date.now();

  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `${marker}-inst-${suffix}`,
      institutionType: "company",
      displayName: `Capoffer ${suffix}`,
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id });

  if (options.paid) {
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
      effectiveFrom: FEE_RULE_FROM,
    });
  }

  const [competition] = await tx
    .insert(competitions)
    .values({
      institutionId: institution!.id,
      slug: `${marker}-comp-${suffix}`,
      title: `Lomba ${suffix}`,
      status: "published",
      mode: "team",
      minTeamSize: 2,
      maxTeamSize: 4,
      registrationStartAt: new Date(now - 10 * DAY_MS),
      registrationEndAt: new Date(now + 30 * DAY_MS),
      eventStartAt: new Date(now + 60 * DAY_MS),
      allowCancellation: true,
      cancellationCutoffDays: 1,
      ...(options.paid
        ? { feeAmount: 150_000, feeCurrency: "IDR" as const, paymentWindowDays: 3 }
        : {}),
    })
    .returning({ id: competitions.id });
  const cabangId = await plantCabangFromCompetition(tx, competition!.id);

  if (options.withDocument) {
    await tx.insert(competitionRequiredDocuments).values({
      competitionId: competition!.id,
      position: 0,
      title: "Surat tugas",
      scope: "once_per_team",
    });
  }

  const teamName = `Tim ${suffix}`;
  const [team] = await tx
    .insert(teams)
    .values({
      competitionId: competition!.id,
      categoryId: cabangId,
      captainId: a.id,
      name: teamName,
      status: "forming",
    })
    .returning({ id: teams.id });

  await tx.insert(teamMemberships).values([
    { teamId: team!.id, userId: a.id, role: "captain", status: "active" },
    { teamId: team!.id, userId: b.id, role: "member", status: "active" },
    { teamId: team!.id, userId: c.id, role: "member", status: "active" },
  ]);

  if (options.submit) {
    await submitTeamRegistration(a.id, competition!.id, team!.id, tx as never);
  }

  return {
    organiserId: organiser.id,
    captainId: a.id,
    memberBId: b.id,
    memberCId: c.id,
    institutionId: institution!.id,
    competitionId: competition!.id,
    teamId: team!.id,
    names: { A: a.username, B: b.username, C: c.username },
    teamName,
  };
};

const refusalOf = async (
  work: Promise<unknown>,
): Promise<{ code: string; status: number } | null> => {
  try {
    await work;
  } catch (error) {
    if (!(error instanceof TeamError)) throw error;
    return { code: error.code, status: error.status };
  }
  return null;
};

const manualRefusalOf = async (work: Promise<unknown>): Promise<ManualProofError> => {
  try {
    await work;
  } catch (error) {
    if (error instanceof ManualProofError) return error;
    throw error;
  }
  throw new Error("expected the work to be refused with a ManualProofError");
};

const offerOrFail = async (tx: Tx, world: World, from: string, to: string): Promise<string> => {
  const membershipId = await membershipIdOf(tx, world.teamId, to);
  const result = await offerCaptainRole(from, world.teamId, { membershipId }, tx as never);
  if (!result.ok) throw new Error(`the offer was refused: ${result.code}`);
  return result.offerId;
};

const teamOf = async (tx: Tx, teamId: string) => {
  const [team] = await tx.select().from(teams).where(eq(teams.id, teamId));
  return team!;
};

const roleOf = async (tx: Tx, teamId: string, userId: string): Promise<string> => {
  const [row] = await tx
    .select({ role: teamMemberships.role })
    .from(teamMemberships)
    .where(
      and(
        eq(teamMemberships.teamId, teamId),
        eq(teamMemberships.userId, userId),
        eq(teamMemberships.status, "active"),
      ),
    );
  return row!.role;
};

const activeCaptainCount = async (tx: Tx, teamId: string): Promise<number> => {
  const rows = await tx
    .select({ id: teamMemberships.id })
    .from(teamMemberships)
    .where(
      and(
        eq(teamMemberships.teamId, teamId),
        eq(teamMemberships.role, "captain"),
        eq(teamMemberships.status, "active"),
      ),
    );
  return rows.length;
};

const offerStatusOf = async (tx: Tx, offerId: string): Promise<string> => {
  const [offer] = await tx
    .select({ status: teamCaptainOffers.status })
    .from(teamCaptainOffers)
    .where(eq(teamCaptainOffers.id, offerId));
  return offer!.status;
};

const registrationIdOf = async (tx: Tx, world: World, userId: string): Promise<string> => {
  const [row] = await tx
    .select({ id: competitionRegistrations.id })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.teamId, world.teamId),
        eq(competitionRegistrations.studentId, userId),
      ),
    );
  return row!.id;
};

const membershipIdOf = async (tx: Tx, teamId: string, userId: string): Promise<string> => {
  const [row] = await tx
    .select({ id: teamMemberships.id })
    .from(teamMemberships)
    .where(and(eq(teamMemberships.teamId, teamId), eq(teamMemberships.userId, userId)));
  return row!.id;
};

const inboxOf = async (tx: Tx, userId: string) =>
  tx
    .select({ type: notifications.type, title: notifications.title, body: notifications.body })
    .from(notifications)
    .where(eq(notifications.userId, userId));

const withDelivery = async (tx: Tx, work: () => Promise<void>): Promise<void> => {
  deliveryState.database = tx;
  try {
    await work();
  } finally {
    deliveryState.database = null;
  }
};

const removeRequest = (world: World, registrationId: string, overrides = {}) => ({
  actorUserId: world.organiserId,
  institutionId: world.institutionId,
  competitionId: world.competitionId,
  registrationId,
  reason: REASON,
  confirmWholeTeam: false,
  newCaptainUserId: null,
  now: new Date(),
  ...overrides,
});

const paymentIdOfTeam = async (tx: Tx, world: World): Promise<string> => {
  const anchorId = await registrationIdOf(tx, world, world.captainId);
  const [payment] = await tx
    .select({ id: financePayments.id })
    .from(financePayments)
    .where(eq(financePayments.competitionRegistrationId, anchorId));
  return payment!.id;
};

const proofKey = (world: World, paymentId: string): string =>
  `payment-proofs/${world.competitionId}/${paymentId}/${randomUUID()}`;

const sendProof = async (tx: Tx, world: World, paymentId: string, senderId: string) =>
  submitManualPaymentProof(
    {
      paymentId,
      submittedByUserId: senderId,
      r2Key: proofKey(world, paymentId),
      originalFileName: "bukti.jpg",
    },
    tx as never,
  );

// The first rejection of a proof cannot forbid a new one, so a barred proof is rejected once and
// sent again before.
const rejectOnceThenResend = async (
  tx: Tx,
  world: World,
  paymentId: string,
  proofId: string,
  senderId: string,
): Promise<void> => {
  await rejectManualPaymentProof(
    world.institutionId,
    world.organiserId,
    proofId,
    "Bukti tidak terbaca",
    true,
    tx as never,
  );
  await reopenManualPaymentProof(
    {
      proofId,
      submittedByUserId: senderId,
      r2Key: proofKey(world, paymentId),
      originalFileName: "bukti-ulang.jpg",
    },
    tx as never,
  );
};

describe.skipIf(skipWithoutDatabase)("a captain passes the role (real database)", () => {
  it("T1 a captain passes the role and the member accepts", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { paid: false, submit: true, withDocument: true });
      const aRegistration = await registrationIdOf(tx, world, world.captainId);
      const bRegistration = await registrationIdOf(tx, world, world.memberBId);

      const [onA] = await tx
        .select({ registrationId: competitionDocumentRequests.registrationId })
        .from(competitionDocumentRequests)
        .where(eq(competitionDocumentRequests.title, "Surat tugas"));
      expect(onA).toBeDefined();
      const requestsBefore = await tx
        .select({ registrationId: competitionDocumentRequests.registrationId })
        .from(competitionDocumentRequests)
        .where(eq(competitionDocumentRequests.registrationId, aRegistration));
      expect(requestsBefore).toHaveLength(1);

      const offerId = await offerOrFail(tx, world, world.captainId, world.memberBId);
      expect(enqueueSpies.enqueueTeamCaptainOfferReceived).toHaveBeenCalledWith({ offerId });

      const accepted = await acceptCaptainOffer(offerId, world.memberBId, tx as never);
      expect(accepted).toMatchObject({ ok: true, status: "accepted", teamId: world.teamId });

      expect((await teamOf(tx, world.teamId)).captainId).toBe(world.memberBId);
      expect(await roleOf(tx, world.teamId, world.memberBId)).toBe("captain");
      expect(await roleOf(tx, world.teamId, world.captainId)).toBe("member");
      expect(await activeCaptainCount(tx, world.teamId)).toBe(1);
      expect(await offerStatusOf(tx, offerId)).toBe("accepted");

      const onB = await tx
        .select({ registrationId: competitionDocumentRequests.registrationId })
        .from(competitionDocumentRequests)
        .where(
          and(
            eq(competitionDocumentRequests.title, "Surat tugas"),
            inArray(competitionDocumentRequests.registrationId, [aRegistration, bRegistration]),
          ),
        );
      expect(onB.map((row) => row.registrationId)).toEqual([bRegistration]);

      expect(enqueueSpies.enqueueTeamCaptainOfferAnswered).toHaveBeenCalledWith({
        offerId,
        answer: "accepted",
      });
      await withDelivery(tx, async () => {
        await processTeamCaptainOfferAnsweredJob({
          id: "job-answered",
          data: { offerId, answer: "accepted" },
        } as never);
        const changed = enqueueSpies.enqueueTeamCaptainChanged.mock.calls.map(([call]) => call);
        for (const call of changed) {
          await processTeamCaptainChangedJob({ id: "job-changed", data: call } as never);
        }
      });

      expect(await inboxOf(tx, world.captainId)).toEqual([
        expect.objectContaining({
          title: "Tawaran diterima",
          body: `${world.names.B} sekarang kapten ${world.teamName}.`,
        }),
      ]);
      expect(await inboxOf(tx, world.memberCId)).toEqual([
        expect.objectContaining({
          title: "Kapten tim berganti",
          body: `Kapten ${world.teamName} sekarang ${world.names.B}.`,
        }),
      ]);
      expect(await inboxOf(tx, world.memberBId)).toEqual([]);
    });
  });

  it("an offer taken moves the live team document, not one from an earlier registration", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { paid: false, submit: true, withDocument: true });
      const earlierRegistrationOfAndi = await registrationIdOf(tx, world, world.captainId);
      await cancelTeamRegistration(
        world.captainId,
        world.competitionId,
        world.teamId,
        "Berhalangan",
        tx as never,
      );
      const resubmitted = await submitTeamRegistration(
        world.captainId,
        world.competitionId,
        world.teamId,
        tx as never,
      );
      const liveRowOf = (userId: string): string =>
        resubmitted.registrations.find((row) => row.studentId === userId)!.id;
      const andiLiveRow = liveRowOf(world.captainId);
      const budiLiveRow = liveRowOf(world.memberBId);

      const requestsOn = async (registrationId: string) =>
        tx
          .select()
          .from(competitionDocumentRequests)
          .where(
            and(
              eq(competitionDocumentRequests.registrationId, registrationId),
              eq(competitionDocumentRequests.title, "Surat tugas"),
            ),
          );
      const [earlierRequest] = await requestsOn(earlierRegistrationOfAndi);
      const [requestWithAndisFile] = await requestsOn(andiLiveRow);
      await tx.insert(competitionDocumentRequestFiles).values({
        requestId: requestWithAndisFile!.id,
        r2Key: `registration-documents/test/${requestWithAndisFile!.id}/${uniqueSuffix()}`,
        originalFileName: "surat.pdf",
        fileSizeBytes: 100,
        contentType: "application/pdf",
      });
      await tx
        .update(competitionDocumentRequests)
        .set({ status: "submitted", submittedAt: new Date() })
        .where(eq(competitionDocumentRequests.id, requestWithAndisFile!.id));

      const offerId = await offerOrFail(tx, world, world.captainId, world.memberBId);
      await acceptCaptainOffer(offerId, world.memberBId, tx as never);

      const onBudisLiveRow = await requestsOn(budiLiveRow);
      const onAndisLiveRow = await requestsOn(andiLiveRow);
      const [earlierRequestNow] = await requestsOn(earlierRegistrationOfAndi);
      expect({
        onBudisLiveRow: onBudisLiveRow.map((request) => ({
          id: request.id,
          status: request.status,
        })),
        onAndisLiveRow: onAndisLiveRow.length,
        earlierRequest: {
          registrationId: earlierRequestNow!.registrationId,
          status: earlierRequestNow!.status,
        },
      }).toEqual({
        onBudisLiveRow: [{ id: requestWithAndisFile!.id, status: "submitted" }],
        onAndisLiveRow: 0,
        earlierRequest: { registrationId: earlierRegistrationOfAndi, status: "requested" },
      });
      expect(earlierRequest!.id).toBe(earlierRequestNow!.id);
    });
  });

  it("T2 one open offer per team", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { paid: false, submit: true });
      await offerOrFail(tx, world, world.captainId, world.memberBId);

      const membershipId = await membershipIdOf(tx, world.teamId, world.memberCId);
      const second = await refusalOf(
        offerCaptainRole(world.captainId, world.teamId, { membershipId }, tx as never),
      );

      expect(second).toEqual({ code: "team_captain_offer_open", status: 409 });
    });
  });

  it("T3 an offer after the close expires", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { paid: false, submit: true });
      const offerId = await offerOrFail(tx, world, world.captainId, world.memberBId);

      await tx
        .update(competitions)
        .set({ registrationEndAt: new Date(Date.now() - 60_000) })
        .where(eq(competitions.id, world.competitionId));
      await copyCompetitionSettingsToCabang(tx, world.competitionId);

      const result = await acceptCaptainOffer(offerId, world.memberBId, tx as never);

      expect(result).toEqual({ ok: false, code: "captain_offer_registration_closed" });
      expect(await offerStatusOf(tx, offerId)).toBe("expired");
      expect((await teamOf(tx, world.teamId)).captainId).toBe(world.captainId);
    });
  });

  it("T4 an offer to a member who left lapses", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { paid: false, submit: false });
      const offerId = await offerOrFail(tx, world, world.captainId, world.memberBId);
      const membershipId = await membershipIdOf(tx, world.teamId, world.memberBId);

      await removeTeamMember(world.memberBId, world.teamId, membershipId, tx as never);

      expect(await offerStatusOf(tx, offerId)).toBe("lapsed");
      expect(enqueueSpies.enqueueTeamCaptainOfferAnswered).toHaveBeenCalledWith({
        offerId,
        answer: "lapsed",
      });
      await withDelivery(tx, () =>
        processTeamCaptainOfferAnsweredJob({
          id: "job-lapsed",
          data: { offerId, answer: "lapsed" },
        } as never),
      );
      expect(await inboxOf(tx, world.captainId)).toEqual([
        expect.objectContaining({ title: "Tawaran kapten tidak berlaku" }),
      ]);
    });
  });

  it("T5 an accept is refused when the maker is no longer captain", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { paid: false, submit: true });
      const offerId = await offerOrFail(tx, world, world.captainId, world.memberBId);
      const captainRegistration = await registrationIdOf(tx, world, world.captainId);

      await removeParticipant(
        removeRequest(world, captainRegistration, { newCaptainUserId: world.memberCId }),
        tx as never,
      );

      expect(await offerStatusOf(tx, offerId)).toBe("superseded");

      const refusal = await refusalOf(acceptCaptainOffer(offerId, world.memberBId, tx as never));

      expect(refusal).toEqual({ code: "captain_offer_not_open", status: 409 });
      expect((await teamOf(tx, world.teamId)).captainId).toBe(world.memberCId);
      expect(await activeCaptainCount(tx, world.teamId)).toBe(1);
    });
  });

  it("T5b an accept whose maker is no longer captain writes superseded", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { paid: false, submit: true });
      const offerId = await offerOrFail(tx, world, world.captainId, world.memberBId);

      // Hand-built on purpose: the offer's guard and the host's hand-over make this state
      // unreachable through production paths, and this test measures the accept's own re-check.
      await tx
        .update(teamMemberships)
        .set({ role: "member" })
        .where(
          and(
            eq(teamMemberships.teamId, world.teamId),
            eq(teamMemberships.userId, world.captainId),
          ),
        );
      await tx
        .update(teamMemberships)
        .set({ role: "captain" })
        .where(
          and(
            eq(teamMemberships.teamId, world.teamId),
            eq(teamMemberships.userId, world.memberCId),
          ),
        );
      await tx.update(teams).set({ captainId: world.memberCId }).where(eq(teams.id, world.teamId));

      const result = await acceptCaptainOffer(offerId, world.memberBId, tx as never);

      expect(result).toEqual({ ok: false, code: "captain_offer_superseded" });
      expect(await offerStatusOf(tx, offerId)).toBe("superseded");
      expect((await teamOf(tx, world.teamId)).captainId).toBe(world.memberCId);
      expect(await activeCaptainCount(tx, world.teamId)).toBe(1);
    });
  });

  it("T6 a hand-over waits for an open team payment", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { paid: true, submit: true });

      const membershipId = await membershipIdOf(tx, world.teamId, world.memberBId);
      const refusal = await refusalOf(
        offerCaptainRole(world.captainId, world.teamId, { membershipId }, tx as never),
      );

      expect(refusal).toEqual({ code: "team_captain_offer_payment_open", status: 409 });
    });
  });

  it("T7 a captain-only write after a hand-over is refused for the old captain", async () => {
    // This reaches the fast check before the transaction. The re-check under the team row lock is
    // not measured by a race test here.
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { paid: false, submit: false });
      const offerId = await offerOrFail(tx, world, world.captainId, world.memberBId);
      await acceptCaptainOffer(offerId, world.memberBId, tx as never);
      const memberCMembership = await membershipIdOf(tx, world.teamId, world.memberCId);

      const disband = await refusalOf(disbandTeam(world.captainId, world.teamId, tx as never));
      const invite = await refusalOf(
        inviteTeamMember(
          world.captainId,
          world.teamId,
          { invitedIdentifier: "orang.baru@example.test" },
          tx as never,
        ),
      );
      // The remove-member path answers a caller who is neither the captain nor the member
      // themselves with team_forbidden, which is its existing contract.
      const remove = await refusalOf(
        removeTeamMember(world.captainId, world.teamId, memberCMembership, tx as never),
      );

      expect(disband?.code).toBe("team_not_captain");
      expect(invite?.code).toBe("team_not_captain");
      expect(remove?.code).toBe("team_forbidden");
      expect((await teamOf(tx, world.teamId)).status).toBe("forming");
      expect(await roleOf(tx, world.teamId, world.memberCId)).toBe("member");
      expect((await teamOf(tx, world.teamId)).captainId).toBe(world.memberBId);
    });
  });

  it("withdraw and decline leave the captain where they were", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { paid: false, submit: true });

      const first = await offerOrFail(tx, world, world.captainId, world.memberBId);
      expect(await withdrawCaptainOffer(world.captainId, world.teamId, first, tx as never)).toEqual(
        { ok: true, status: "withdrawn" },
      );

      const second = await offerOrFail(tx, world, world.captainId, world.memberCId);
      const declined = await declineCaptainOffer(second, world.memberCId, tx as never);
      expect(declined).toEqual({ ok: true, status: "declined" });
      expect(enqueueSpies.enqueueTeamCaptainOfferAnswered).toHaveBeenCalledWith({
        offerId: second,
        answer: "declined",
      });

      expect((await teamOf(tx, world.teamId)).captainId).toBe(world.captainId);
      const strangerRefusal = await refusalOf(
        acceptCaptainOffer(second, world.memberBId, tx as never),
      );
      expect(strangerRefusal).toEqual({ code: "captain_offer_not_found", status: 404 });
    });
  });

  it("an offer to a person who is not an active member, or to the captain, is refused", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { paid: false, submit: true });
      const outsider = await seedUser(tx, "capoffer", "out", uniqueSuffix());
      await tx
        .insert(teamMemberships)
        .values({ teamId: world.teamId, userId: outsider.id, role: "member", status: "removed" });
      const outsiderMembershipId = await membershipIdOf(tx, world.teamId, outsider.id);
      const ownMembershipId = await membershipIdOf(tx, world.teamId, world.captainId);

      const toOutsider = await refusalOf(
        offerCaptainRole(
          world.captainId,
          world.teamId,
          { membershipId: outsiderMembershipId },
          tx as never,
        ),
      );
      const toSelf = await refusalOf(
        offerCaptainRole(
          world.captainId,
          world.teamId,
          { membershipId: ownMembershipId },
          tx as never,
        ),
      );

      expect(toOutsider).toEqual({ code: "captain_offer_target_invalid", status: 422 });
      expect(toSelf).toEqual({ code: "captain_offer_target_invalid", status: 422 });
    });
  });

  it("the received notice reaches the member", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { paid: false, submit: true });
      const offerId = await offerOrFail(tx, world, world.captainId, world.memberBId);

      await withDelivery(tx, () =>
        processTeamCaptainOfferReceivedJob({ id: "job-received", data: { offerId } } as never),
      );

      const [competition] = await tx
        .select({ title: competitions.title })
        .from(competitions)
        .where(eq(competitions.id, world.competitionId));
      expect(await inboxOf(tx, world.memberBId)).toEqual([
        expect.objectContaining({
          title: "Tawaran kapten",
          body: `${world.names.A} menawarkan peran kapten ${world.teamName} di ${competition!.title}. Buka Kotak masuk untuk menerima atau menolak.`,
        }),
      ]);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the team's one payment (real database)", () => {
  it("answers the record route with the sender's name, which the panel reads", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { paid: true, submit: true });
      const paymentId = await paymentIdOfTeam(tx, world);
      const registrationId = await registrationIdOf(tx, world, world.memberBId);
      await sendProof(tx, world, paymentId, world.memberCId);
      routeSession.userId = world.memberBId;
      const context = {
        params: Promise.resolve({ competitionId: world.competitionId, registrationId }),
      };
      const requestWith = (body: object) =>
        new Request("http://localhost/api/v1/payment", {
          method: "POST",
          headers: { "content-type": "application/json", [SESSION_USER_HEADER]: world.memberBId },
          body: JSON.stringify(body),
        });

      await withDelivery(tx, async () => {
        const response = await recordProofRoute(
          requestWith({
            r2Key: proofKey(world, paymentId),
            originalFileName: "bukti.jpg",
          }),
          context,
        );

        expect(response.status).toBe(409);
        const serverSentence = `Bukti transfer tim ini sudah dikirim oleh ${world.names.C}. Jika Anda juga sudah mentransfer, hubungi penyelenggara.`;
        expect(await response.clone().json()).toEqual({
          error: {
            code: "team_payment_proof_already_sent",
            message: serverSentence,
            details: { senderName: world.names.C },
          },
        });
        expect(await refusalMessage(response.clone(), {}, "fallback", "en")).toBe(
          `${world.names.C} has already sent the proof of transfer for your team. If you have also made a transfer, contact the organizer.`,
        );
        expect(await refusalMessage(response, {}, "fallback", "id")).toBe(serverSentence);

        // The upload address is refused before the proof service is asked about the sender.
        const address = await uploadAddressRoute(
          requestWith({ fileName: "bukti.jpg", sizeBytes: 2048 }),
          context,
        );
        expect(address.status).toBe(409);
        expect((await address.json()).error.code).toBe("manual_proof_resubmission_barred");
      });
    });
  });

  it("T8 any active member sends the team's proof", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { paid: true, submit: true });
      const paymentId = await paymentIdOfTeam(tx, world);

      const grant = await generateManualProofUploadUrl(
        paymentId,
        world.memberCId,
        { fileName: "bukti.jpg", sizeBytes: 2048 },
        tx as never,
      );
      expect(grant.uploadUrl).toBeTruthy();

      const first = await sendProof(tx, world, paymentId, world.memberCId);
      expect(first.submittedByUserId).toBe(world.memberCId);

      const secondSubmit = await manualRefusalOf(sendProof(tx, world, paymentId, world.memberBId));
      expect(secondSubmit.code).toBe("team_payment_proof_already_sent");
      expect(secondSubmit.message).toBe(
        `Bukti transfer tim ini sudah dikirim oleh ${world.names.C}. Jika Anda juga sudah mentransfer, hubungi penyelenggara.`,
      );
      const secondUpload = await manualRefusalOf(
        generateManualProofUploadUrl(
          paymentId,
          world.memberBId,
          { fileName: "bukti.jpg", sizeBytes: 2048 },
          tx as never,
        ),
      );
      expect(secondUpload.code).toBe("team_payment_proof_already_sent");

      await rejectManualPaymentProof(
        world.institutionId,
        world.organiserId,
        first.id,
        "Nominal tidak sesuai",
        true,
        tx as never,
      );
      const resent = await reopenManualPaymentProof(
        {
          proofId: first.id,
          submittedByUserId: world.memberBId,
          r2Key: proofKey(world, paymentId),
          originalFileName: "bukti-baru.jpg",
        },
        tx as never,
      );

      expect(resent.submittedByUserId).toBe(world.memberBId);
      const attempts = await tx
        .select({ submittedByUserId: financeManualPaymentProofAttempts.submittedByUserId })
        .from(financeManualPaymentProofAttempts)
        .where(eq(financeManualPaymentProofAttempts.proofId, first.id));
      expect(attempts.map((attempt) => attempt.submittedByUserId)).toEqual([world.memberCId]);
    });
  });

  it("T9 a removed member cannot send a proof", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { paid: true, submit: true });
      const paymentId = await paymentIdOfTeam(tx, world);
      const memberCRegistration = await registrationIdOf(tx, world, world.memberCId);

      await removeParticipant(removeRequest(world, memberCRegistration), tx as never);

      const refusal = await manualRefusalOf(sendProof(tx, world, paymentId, world.memberCId));

      expect(refusal.code).toBe("manual_proof_payment_not_found");
      const proofs = await tx
        .select({ id: financeManualPaymentProofs.id })
        .from(financeManualPaymentProofs)
        .where(eq(financeManualPaymentProofs.paymentId, paymentId));
      expect(proofs).toEqual([]);
    });
  });

  it("T10 the verdict guard refuses the proof's sender", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { paid: true, submit: true });
      const paymentId = await paymentIdOfTeam(tx, world);
      const proof = await sendProof(tx, world, paymentId, world.memberCId);
      await rejectOnceThenResend(tx, world, paymentId, proof.id, world.memberCId);
      await rejectManualPaymentProof(
        world.institutionId,
        world.organiserId,
        proof.id,
        "Bukti tidak terbaca",
        false,
        tx as never,
      );
      await removeParticipant(
        removeRequest(world, await registrationIdOf(tx, world, world.memberCId)),
        tx as never,
      );
      // No product path gives a candidate the operator role, so the fixture sets it.
      await tx.update(users).set({ role: "finance_ops" }).where(eq(users.id, world.memberCId));

      const refusal = await manualRefusalOf(
        voidPaymentProofAsOps(world.memberCId, proof.id, "Mencoba membuka kembali", tx as never),
      );

      expect(refusal.code).toBe("payment_proof_own_place");
      const [after] = await tx
        .select({ status: financeManualPaymentProofs.status })
        .from(financeManualPaymentProofs)
        .where(eq(financeManualPaymentProofs.id, proof.id));
      expect(after!.status).toBe("rejected");
    });
  });

  it("T11 money notices go to the whole group", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { paid: true, submit: true });
      const paymentId = await paymentIdOfTeam(tx, world);
      const proof = await sendProof(tx, world, paymentId, world.memberCId);

      const group = await loadCompetitionPaymentGroupUserIds(world.competitionId, tx as never);
      expect([...group].sort()).toEqual([world.captainId, world.memberBId, world.memberCId].sort());

      // The competition is cancelled: every row of the team is cancelled in one batch.
      const cancelledAt = new Date();
      await tx
        .update(competitionRegistrations)
        .set({
          status: "cancelled",
          cancellationReason: INSTITUTION_CANCELLATION_REASON,
          cancelledAt,
        })
        .where(eq(competitionRegistrations.competitionId, world.competitionId));
      await tx
        .update(competitions)
        .set({ cancelledAt, status: "archived" })
        .where(eq(competitions.id, world.competitionId));
      await copyCompetitionSettingsToCabang(tx, world.competitionId);
      await withDelivery(tx, () =>
        processCompetitionCancelledJob({
          id: "job-cancelled",
          data: { competitionId: world.competitionId, epoch: cancelledAt.getTime() },
        } as never),
      );
      for (const userId of [world.captainId, world.memberBId, world.memberCId]) {
        const [notice] = await inboxOf(tx, userId);
        expect(notice?.body, userId).toContain("dana tersebut ada di rekening penyelenggara");
      }

      // The freeze lifts while the proof waits for a decision, so the notice names no deadline.
      await tx
        .update(competitionRegistrations)
        .set({ status: "confirmed", cancellationReason: null, cancelledAt: null })
        .where(eq(competitionRegistrations.competitionId, world.competitionId));
      await tx
        .update(competitions)
        .set({ cancelledAt: null, status: "published" })
        .where(eq(competitions.id, world.competitionId));
      await copyCompetitionSettingsToCabang(tx, world.competitionId);
      const sendLiftNotice = async (): Promise<void> => {
        await tx.delete(notifications);
        await withDelivery(tx, () =>
          processCompetitionFreezeNoticeJob({
            id: "job-freeze",
            data: {
              competitionId: world.competitionId,
              kind: "lifted",
              audience: "participants",
              dateCheckRequired: false,
              epoch: Date.now(),
            },
          } as never),
        );
      };
      await sendLiftNotice();
      for (const userId of [world.captainId, world.memberBId, world.memberCId]) {
        const [notice] = await inboxOf(tx, userId);
        expect(notice?.body, userId).toContain("Pendaftaran Anda tetap tersimpan.");
        expect(notice?.body, userId).not.toContain("Anda bisa melanjutkan pembayaran sampai");
        expect(notice?.body, userId).not.toContain("Kirim bukti transfer baru sebelum");
      }

      // The rejected proof starts a new deadline, and any member of the team may send the next
      // proof, so every member is told it.
      await rejectManualPaymentProof(
        world.institutionId,
        world.organiserId,
        proof.id,
        "Bukti tidak terbaca",
        true,
        tx as never,
      );
      await sendLiftNotice();
      for (const userId of [world.captainId, world.memberBId, world.memberCId]) {
        const [notice] = await inboxOf(tx, userId);
        expect(notice?.body, userId).toContain("Kirim bukti transfer baru sebelum");
      }
    });
  });

  it("T12 the removal payment sentence goes to a sender", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { paid: true, submit: true });
      const paymentId = await paymentIdOfTeam(tx, world);
      const proof = await sendProof(tx, world, paymentId, world.memberCId);
      await rejectOnceThenResend(tx, world, paymentId, proof.id, world.memberCId);
      await rejectManualPaymentProof(
        world.institutionId,
        world.organiserId,
        proof.id,
        "Bukti tidak terbaca",
        false,
        tx as never,
      );

      await removeParticipant(
        removeRequest(world, await registrationIdOf(tx, world, world.captainId), {
          confirmWholeTeam: true,
        }),
        tx as never,
      );

      const removals = await tx
        .select({
          id: competitionParticipantRemovals.id,
          userId: competitionParticipantRemovals.removedUserId,
        })
        .from(competitionParticipantRemovals)
        .where(eq(competitionParticipantRemovals.competitionId, world.competitionId));
      const sentenceByUser = new Map(
        enqueueSpies.enqueueParticipantRemoved.mock.calls.map(([call]) => {
          const removal = removals.find((row) => row.id === call.removalId);
          return [removal?.userId, call.includePaymentSentence];
        }),
      );
      expect(sentenceByUser.get(world.memberCId)).toBe(true);
      expect(sentenceByUser.get(world.captainId)).toBe(true);
      expect(sentenceByUser.get(world.memberBId)).toBe(false);
    });
  });
});

// ---- T9b: the membership check and a removal, on two connections --------------------------------

const MARKER = "capfx";
const BARRIER_TIMEOUT_MS = 5_000;
const BARRIER_POLL_MS = 5;

type Connection = {
  sql: postgres.Sql;
  db: ReturnType<typeof drizzle<typeof schema>>;
};

const openConnection = (): Connection => {
  const sql = postgres(TEST_DATABASE_URL!, { max: 1, idle_timeout: 0 });
  return { sql, db: drizzle(sql, { schema }) };
};

let control: Connection;
let barrier: Connection;
let racerOne: Connection;
let racerTwo: Connection;

const backendPidOf = async (connection: Connection): Promise<number> => {
  const rows = await connection.sql<{ pid: number }[]>`select pg_backend_pid() as pid`;
  return Number(rows[0]!.pid);
};

const transitiveBlockersOf = async (waiterPid: number): Promise<number[]> => {
  const rows = await control.sql<{ pid: number }[]>`
    with recursive chain(pid) as (
      select unnest(pg_blocking_pids(${waiterPid}))
      union
      select unnest(pg_blocking_pids(chain.pid)) from chain
    )
    select pid from chain`;
  return rows.map((row) => Number(row.pid));
};

const awaitBlockedBy = async (
  waiterPid: number,
  holderPid: number,
  what: string,
): Promise<void> => {
  const deadline = Date.now() + BARRIER_TIMEOUT_MS;
  let lastSeen: number[] = [];

  while (Date.now() < deadline) {
    lastSeen = await transitiveBlockersOf(waiterPid);
    if (lastSeen.includes(holderPid)) return;
    await new Promise((resolve) => setTimeout(resolve, BARRIER_POLL_MS));
  }

  throw new Error(
    `${what} never queued behind the participation lock this test holds (last blockers ` +
      `[${lastSeen.join(", ")}], holder ${holderPid}). The operation is expected to take that lock; ` +
      `do not raise BARRIER_TIMEOUT_MS.`,
  );
};

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

const settle = <T>(work: Promise<T>): Promise<Settled<T>> =>
  work.then(
    (value) => ({ ok: true as const, value }),
    (error) => ({ ok: false as const, error }),
  );

// Holds the participation lock on the barrier connection and always gives it back, awaiting every
// racer launched through `track` before returning so none commits into the teardown.
const withParticipationLockHeld = async <T>(
  competitionId: string,
  body: (track: <R>(work: Promise<R>) => Promise<Settled<R>>) => Promise<T>,
): Promise<T> => {
  let markAcquired!: () => void;
  const acquired = new Promise<void>((resolve) => (markAcquired = resolve));
  let allowRelease!: () => void;
  const released = new Promise<void>((resolve) => (allowRelease = resolve));

  const holding = barrier.sql.begin(async (tx) => {
    await tx.unsafe("select pg_advisory_xact_lock(hashtext($1))", [
      `competition_participation:${competitionId}`,
    ]);
    markAcquired();
    await released;
  });

  await Promise.race([
    acquired,
    holding.then(() => {
      throw new Error("the barrier transaction ended before it took the participation lock");
    }),
  ]);

  const inFlight: Promise<unknown>[] = [];
  const track = <R>(work: Promise<R>): Promise<Settled<R>> => {
    const settled = settle(work);
    inFlight.push(settled);
    return settled;
  };

  try {
    return await body(track);
  } finally {
    allowRelease();
    await holding.catch(() => undefined);
    await Promise.all(inFlight);
  }
};

const purgeMarkedRows = async (): Promise<void> => {
  const slug = `${MARKER}-%`;
  const username = `${MARKER}_%`;
  const competitionIds = control.sql`select id from competitions where slug like ${slug}`;

  await control.sql`delete from finance_manual_payment_proof_attempts where competition_id in (${competitionIds})`;
  await control.sql`delete from finance_manual_payment_proofs where competition_id in (${competitionIds})`;
  await control.sql`
    delete from finance_payment_events where payment_id in
      (select p.id from finance_payments p
       join competition_registrations r on r.id = p.competition_registration_id
       join competitions c on c.id = r.competition_id where c.slug like ${slug})`;
  await control.sql`
    delete from finance_payment_instruction_snapshots where payment_id in
      (select p.id from finance_payments p
       join competition_registrations r on r.id = p.competition_registration_id
       join competitions c on c.id = r.competition_id where c.slug like ${slug})`;
  await control.sql`
    delete from finance_fee_accruals where payment_id in
      (select p.id from finance_payments p
       join competition_registrations r on r.id = p.competition_registration_id
       join competitions c on c.id = r.competition_id where c.slug like ${slug})`;
  await control.sql`
    delete from finance_payments where competition_registration_id in
      (select r.id from competition_registrations r
       join competitions c on c.id = r.competition_id where c.slug like ${slug})`;
  await control.sql`delete from competition_participant_removals where competition_id in (${competitionIds})`;
  await control.sql`delete from competition_registrations where competition_id in (${competitionIds})`;
  await control.sql`
    delete from team_memberships where team_id in
      (select t.id from teams t join competitions c on c.id = t.competition_id where c.slug like ${slug})`;
  await control.sql`delete from teams where competition_id in (${competitionIds})`;
  await control.sql`delete from finance_fee_disclosure_acknowledgements where competition_id in (${competitionIds})`;
  await control.sql`delete from competitions where slug like ${slug}`;
  await control.sql`
    delete from finance_fee_rules where institution_id in
      (select id from institutions where slug like ${slug})`;
  await control.sql`
    delete from institution_payment_instructions where institution_id in
      (select id from institutions where slug like ${slug})`;
  await control.sql`
    delete from institution_audit_logs where institution_id in
      (select id from institutions where slug like ${slug})`;
  await control.sql`delete from institutions where slug like ${slug}`;
  await control.sql`delete from users where username like ${username}`;
};

const countMarkedSurvivors = async (): Promise<number> => {
  const rows = await control.sql<{ count: string }[]>`
    select (
      (select count(*) from competitions where slug like ${`${MARKER}-%`}) +
      (select count(*) from institutions where slug like ${`${MARKER}-%`}) +
      (select count(*) from users where username like ${`${MARKER}_%`})
    ) as count`;
  return Number(rows[0]!.count);
};

const purgeOnSignal = () => {
  void purgeMarkedRows().catch(() => undefined);
};

beforeAll(async () => {
  if (skipWithoutDatabase) return;
  control = openConnection();
  barrier = openConnection();
  racerOne = openConnection();
  racerTwo = openConnection();
  await control.sql.unsafe("set lock_timeout = '10s'");
  await purgeMarkedRows();
  process.on("SIGINT", purgeOnSignal);
  process.on("SIGTERM", purgeOnSignal);
});

afterEach(async () => {
  if (skipWithoutDatabase) return;
  await purgeMarkedRows();
});

afterAll(async () => {
  await client?.end();
  if (skipWithoutDatabase) return;
  process.off("SIGINT", purgeOnSignal);
  process.off("SIGTERM", purgeOnSignal);
  try {
    await purgeMarkedRows();
    expect(await countMarkedSurvivors(), "this file committed rows and left some behind").toBe(0);
  } finally {
    await Promise.all([
      control?.sql.end(),
      barrier?.sql.end(),
      racerOne?.sql.end(),
      racerTwo?.sql.end(),
    ]);
  }
});

type RaceOutcome = {
  removal: Settled<unknown>;
  proof: Settled<unknown>;
  proofRows: number;
  removalRows: number;
};

// Both operations park on the participation lock, in the order given, and are released together.
const runRemovalAndProof = async (firstIs: "removal" | "proof"): Promise<RaceOutcome> => {
  const world = await seedWorld(control.db as never, {
    paid: true,
    submit: true,
    marker: MARKER,
  });
  const [anchor] = await control.db
    .select({ id: competitionRegistrations.id })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.teamId, world.teamId),
        eq(competitionRegistrations.studentId, world.captainId),
      ),
    );
  const [payment] = await control.db
    .select({ id: financePayments.id })
    .from(financePayments)
    .where(eq(financePayments.competitionRegistrationId, anchor!.id));
  const [memberCRegistration] = await control.db
    .select({ id: competitionRegistrations.id })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.teamId, world.teamId),
        eq(competitionRegistrations.studentId, world.memberCId),
      ),
    );

  const startRemoval = () =>
    removeParticipant(removeRequest(world, memberCRegistration!.id), racerOne.db as never);
  const startProof = () =>
    submitManualPaymentProof(
      {
        paymentId: payment!.id,
        submittedByUserId: world.memberCId,
        r2Key: proofKey(world, payment!.id),
        originalFileName: "bukti.jpg",
      },
      racerTwo.db as never,
    );

  const [barrierPid, removalPid, proofPid] = await Promise.all([
    backendPidOf(barrier),
    backendPidOf(racerOne),
    backendPidOf(racerTwo),
  ]);

  const settled = await withParticipationLockHeld(world.competitionId, async (track) => {
    const parked = { removal: undefined as unknown, proof: undefined as unknown };
    const launch = async (which: "removal" | "proof") => {
      if (which === "removal") {
        parked.removal = track(startRemoval());
        await awaitBlockedBy(removalPid, barrierPid, "the removal");
      } else {
        parked.proof = track(startProof());
        await awaitBlockedBy(proofPid, barrierPid, "the proof submission");
      }
    };
    await launch(firstIs);
    await launch(firstIs === "removal" ? "proof" : "removal");
    return parked as { removal: Promise<Settled<unknown>>; proof: Promise<Settled<unknown>> };
  });

  const [proofCount] = await control.sql<{ count: string }[]>`
    select count(*) as count from finance_manual_payment_proofs where payment_id = ${payment!.id}`;
  const [removalCount] = await control.sql<{ count: string }[]>`
    select count(*) as count from competition_participant_removals
    where competition_id = ${world.competitionId}`;

  return {
    removal: await settled.removal,
    proof: await settled.proof,
    proofRows: Number(proofCount!.count),
    removalRows: Number(removalCount!.count),
  };
};

describe.skipIf(skipWithoutDatabase)("the membership check and a removal (two connections)", () => {
  it("T9b the membership check and a removal are ordered", async () => {
    const removalFirst = await runRemovalAndProof("removal");
    expect(removalFirst.removal.ok, "the removal queued first lands").toBe(true);
    expect(removalFirst.proof.ok, "the proof queued behind it is refused").toBe(false);
    expect((removalFirst.proof as { error: ManualProofError }).error.code).toBe(
      "manual_proof_payment_not_found",
    );
    expect(removalFirst.proofRows).toBe(0);
    expect(removalFirst.removalRows).toBe(1);

    await purgeMarkedRows();

    const proofFirst = await runRemovalAndProof("proof");
    expect(proofFirst.proof.ok, "the proof queued first lands").toBe(true);
    expect(proofFirst.removal.ok, "the removal queued behind it is refused").toBe(false);
    expect((proofFirst.removal as { error: ParticipantRemovalError }).error.code).toBe(
      "payment_transfer_awaiting_review",
    );
    expect(proofFirst.proofRows).toBe(1);
    expect(proofFirst.removalRows).toBe(0);
  });
});
