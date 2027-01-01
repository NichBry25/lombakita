// @vitest-environment node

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
  financePayments,
  institutionAuditLogs,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
  notifications,
  teamInvitations,
  teamMemberships,
  teams,
  userProfiles,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import {
  copyCompetitionSettingsToCabang,
  plantCabangFromCompetition,
} from "@/server/testing/hosted-cabang-seed";
import type { Database } from "@/server/db/client";
import { RegistrationError } from "@/server/registrations/registration-core";
import { TeamError, hashToken } from "@/server/teams/team-core";
import { createIndividualRegistration } from "@/server/registrations/registration-service";
import {
  acceptTeamInvitationForUser,
  createTeam,
  inviteTeamMember,
} from "@/server/teams/team-service";
import {
  cancelTeamRegistration,
  submitTeamRegistration,
} from "@/server/teams/team-registration-service";
import { PUBLIC_COMPETITION_COLUMNS } from "@/server/competitions/competition-access";
import {
  submitManualPaymentProof,
  verifyManualPaymentProof,
} from "@/server/finance/manual-payment-proof-service";
import { appendPaymentEvent } from "@/server/finance/payment-service";
import { mintManualExpiryEventKey } from "@/server/finance/idempotency-key";
import { ParticipantRemovalError } from "@/server/participants/participant-removal-core";
import {
  PARTICIPANT_REMOVAL_LOG_PAGE_SIZE,
  getParticipantRemovalPanelData,
  isRemovedFromCompetition,
  listParticipantRemovals,
  removeParticipant,
  undoParticipantRemoval,
} from "@/server/participants/participant-removal-service";
import { processParticipantRemovedJob } from "@/server/async/jobs/participant-removed";
import { processParticipantRemovalUndoneJob } from "@/server/async/jobs/participant-removal-undone";
import {
  listAuditLogPage,
  type AuditLogQuery,
} from "@/server/institution-workspace/audit-log-query";
import { listUserInbox, type InboxNotificationItem } from "@/server/notifications/inbox-service";
import { writeNotification } from "@/server/notifications/notification-service";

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

const deliveryState = vi.hoisted(() => ({ database: null as unknown }));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return {
    ...actual,
    getDb: () => (deliveryState.database ?? actual.getDb()) as ReturnType<typeof actual.getDb>,
  };
});

const emailSpies = vi.hoisted(() => ({ sendParticipantRemovalNoticeEmail: vi.fn() }));

vi.mock("@/server/participants/participant-removal-notices", () => emailSpies);

beforeEach(() => {
  for (const spy of [
    ...Object.values(enqueueSpies),
    emailSpies.sendParticipantRemovalNoticeEmail,
  ]) {
    spy.mockReset();
    spy.mockResolvedValue({});
  }
});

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

let seq = 0;
const uniqueSuffix = (): string => `${Date.now()}-${seq++}`;

const HOUR_MS = 60 * 60 * 1000;
const T0 = new Date("2026-09-01T03:00:00.000Z");
const REMOVED_AT = new Date(T0.getTime() + HOUR_MS);
const UNDO_AT = new Date(REMOVED_AT.getTime() + HOUR_MS);
const REGISTRATION_END = new Date("2026-10-01T00:00:00.000Z");
const EVENT_START = new Date("2026-11-01T00:00:00.000Z");
const REASON = "Tidak memenuhi syarat peserta";

type Refusal = { code: string; status: number };

const refusalOf = async (work: Promise<unknown>): Promise<Refusal | null> => {
  try {
    await work;
  } catch (error) {
    if (
      error instanceof ParticipantRemovalError ||
      error instanceof RegistrationError ||
      error instanceof TeamError
    ) {
      return { code: error.code, status: error.status };
    }
    throw error;
  }
  return null;
};

type World = {
  marker: string;
  hostId: string;
  institutionId: string;
  competitionId: string;
  cabangId: string;
};

type WorldOptions = {
  marker?: string;
  mode?: "individual" | "team" | "both";
  priced?: boolean;
  minTeamSize?: number;
  maxTeamSize?: number;
};

const seedUser = async (
  tx: Tx,
  marker: string,
  label: string,
): Promise<{ id: string; username: string }> => {
  // Short and with underscores only, because the invite resolver refuses a longer username.
  const username = `${marker}_${label}_${Date.now().toString(36)}${seq++}`;
  const [row] = await tx
    .insert(users)
    .values({ email: `${username}@example.test`, username, candidateVerifiedAt: T0 })
    .returning({ id: users.id });
  return { id: row!.id, username };
};

const seedWorld = async (tx: Tx, options: WorldOptions = {}): Promise<World> => {
  const marker = options.marker ?? "rmvtest";
  const suffix = uniqueSuffix();
  const host = await seedUser(tx, marker, "host");

  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `${marker}-inst-${suffix}`,
      institutionType: "company",
      displayName: `Removal ${suffix}`,
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id });
  await tx.insert(institutionMemberships).values({
    institutionId: institution!.id,
    userId: host.id,
    membershipRole: "institution_owner",
    status: "active",
  });

  if (options.priced) {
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
  }

  const [competition] = await tx
    .insert(competitions)
    .values({
      institutionId: institution!.id,
      slug: `${marker}-comp-${suffix}`,
      title: `Lomba ${suffix}`,
      status: "published",
      mode: options.mode ?? "both",
      minTeamSize: options.minTeamSize ?? 2,
      maxTeamSize: options.maxTeamSize ?? 4,
      registrationStartAt: new Date("2026-08-25T00:00:00.000Z"),
      registrationEndAt: REGISTRATION_END,
      eventStartAt: EVENT_START,
      allowCancellation: true,
      cancellationCutoffDays: 1,
      ...(options.priced
        ? { feeAmount: 150_000, feeCurrency: "IDR" as const, paymentWindowDays: 3 }
        : {}),
    })
    .returning({ id: competitions.id });
  const cabangId = await plantCabangFromCompetition(tx, competition!.id);

  return {
    marker,
    hostId: host.id,
    institutionId: institution!.id,
    competitionId: competition!.id,
    cabangId,
  };
};

const registerIndividual = async (tx: Tx, world: World, label: string) => {
  const candidate = await seedUser(tx, world.marker, label);
  const registration = await createIndividualRegistration(
    candidate.id,
    world.competitionId,
    tx as never,
    T0,
  );
  return { ...candidate, registrationId: registration.id };
};

type SeededTeam = {
  teamId: string;
  captainId: string;
  memberIds: string[];
  usernames: Map<string, string>;
  rowIdByUser: Map<string, string>;
};

// A forming team made the way createTeam and an accepted invitation make it, then registered by
// the production submit path.
const registerTeam = async (tx: Tx, world: World, memberCount: number): Promise<SeededTeam> => {
  const captain = await seedUser(tx, world.marker, "captain");
  const members = [];
  for (let index = 0; index < memberCount - 1; index += 1) {
    members.push(await seedUser(tx, world.marker, `member${index}`));
  }

  const [team] = await tx
    .insert(teams)
    .values({
      competitionId: world.competitionId,
      categoryId: world.cabangId,
      captainId: captain.id,
      name: `Tim ${uniqueSuffix()}`,
      status: "forming",
    })
    .returning({ id: teams.id });
  await tx.insert(teamMemberships).values([
    { teamId: team!.id, userId: captain.id, role: "captain", status: "active" },
    ...members.map((member) => ({
      teamId: team!.id,
      userId: member.id,
      role: "member" as const,
      status: "active" as const,
    })),
  ]);

  const submitted = await submitTeamRegistration(
    captain.id,
    world.competitionId,
    team!.id,
    tx as never,
    T0,
  );

  return {
    teamId: team!.id,
    captainId: captain.id,
    memberIds: members.map((member) => member.id),
    usernames: new Map([captain, ...members].map((user) => [user.id, user.username])),
    rowIdByUser: new Map(submitted.registrations.map((row) => [row.studentId, row.id])),
  };
};

const removeRequest = (world: World, registrationId: string, overrides = {}) => ({
  actorUserId: world.hostId,
  institutionId: world.institutionId,
  competitionId: world.competitionId,
  registrationId,
  reason: REASON,
  confirmWholeTeam: false,
  newCaptainUserId: null,
  now: REMOVED_AT,
  ...overrides,
});

const undoRequest = (world: World, registrationId: string, overrides = {}) => ({
  actorUserId: world.hostId,
  institutionId: world.institutionId,
  competitionId: world.competitionId,
  registrationId,
  now: UNDO_AT,
  ...overrides,
});

const registrationOf = async (tx: Tx, registrationId: string) => {
  const [row] = await tx
    .select({
      status: competitionRegistrations.status,
      cancelledAt: competitionRegistrations.cancelledAt,
      cancellationReason: competitionRegistrations.cancellationReason,
    })
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.id, registrationId));
  return row!;
};

const removalRowsOf = (tx: Tx, competitionId: string) =>
  tx
    .select()
    .from(competitionParticipantRemovals)
    .where(eq(competitionParticipantRemovals.competitionId, competitionId));

const auditActionsOf = async (tx: Tx, institutionId: string): Promise<string[]> => {
  const rows = await tx
    .select({ action: institutionAuditLogs.action })
    .from(institutionAuditLogs)
    .where(eq(institutionAuditLogs.institutionId, institutionId));
  return rows.map((row) => row.action).sort();
};

const paymentIdOf = async (tx: Tx, registrationId: string): Promise<string> => {
  const [payment] = await tx
    .select({ id: financePayments.id })
    .from(financePayments)
    .where(eq(financePayments.competitionRegistrationId, registrationId));
  return payment!.id;
};

const sendProof = async (
  tx: Tx,
  paymentId: string,
  payerUserId: string,
  competitionId: string,
): Promise<string> => {
  const proof = await submitManualPaymentProof(
    {
      paymentId,
      submittedByUserId: payerUserId,
      r2Key: `payment-proofs/${competitionId}/${paymentId}/${randomUUID()}`,
      originalFileName: "bukti.jpg",
    },
    tx as never,
  );
  return proof.id;
};

const teamStatusOf = async (tx: Tx, teamId: string): Promise<string> => {
  const [team] = await tx.select({ status: teams.status }).from(teams).where(eq(teams.id, teamId));
  return team!.status;
};

const membershipsOf = (tx: Tx, teamId: string) =>
  tx
    .select({
      userId: teamMemberships.userId,
      role: teamMemberships.role,
      status: teamMemberships.status,
    })
    .from(teamMemberships)
    .where(eq(teamMemberships.teamId, teamId));

describe.skipIf(skipWithoutDatabase)("a host removes a participant", () => {
  it("a host removes an individual with a reason", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { mode: "individual" });
      const person = await registerIndividual(tx, world, "person");

      const removed = await removeParticipant(
        removeRequest(world, person.registrationId),
        tx as never,
      );

      const row = await registrationOf(tx, person.registrationId);
      const removals = await removalRowsOf(tx, world.competitionId);
      expect({
        removedCount: removed.removedCount,
        status: row.status,
        cancelledAt: row.cancelledAt,
        cancellationReason: row.cancellationReason,
        removalCount: removals.length,
        reason: removals[0]?.reason,
        previousStatus: removals[0]?.previousStatus,
        removedUserId: removals[0]?.removedUserId,
        removedByUserId: removals[0]?.removedByUserId,
        scope: removals[0]?.scope,
        audit: await auditActionsOf(tx, world.institutionId),
        jobs: enqueueSpies.enqueueParticipantRemoved.mock.calls,
      }).toEqual({
        removedCount: 1,
        status: "cancelled",
        cancelledAt: REMOVED_AT,
        cancellationReason: "removed_by_host",
        removalCount: 1,
        reason: REASON,
        previousStatus: "confirmed",
        removedUserId: person.id,
        removedByUserId: world.hostId,
        scope: "participant",
        audit: ["participant.removed"],
        jobs: [[{ removalId: removals[0]!.id, includePaymentSentence: false }]],
      });
      expect(removals[0]!.removalGroupId).toBe(removed.removalGroupId);
    });
  });

  it("a removed person cannot come back", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { mode: "both" });
      const person = await registerIndividual(tx, world, "person");
      await removeParticipant(removeRequest(world, person.registrationId), tx as never);

      const individualRefusal = await refusalOf(
        createIndividualRegistration(person.id, world.competitionId, tx as never, T0),
      );
      const teamRefusal = await refusalOf(
        createTeam(person.id, world.competitionId, { name: "Tim baru" }, tx as never, T0),
      );

      const captain = await seedUser(tx, world.marker, "captain");
      const [formingTeam] = await tx
        .insert(teams)
        .values({
          competitionId: world.competitionId,
          categoryId: world.cabangId,
          captainId: captain.id,
          name: "Tim terbentuk",
          status: "forming",
        })
        .returning({ id: teams.id });
      await tx.insert(teamMemberships).values({
        teamId: formingTeam!.id,
        userId: captain.id,
        role: "captain",
        status: "active",
      });
      const [invitation] = await tx
        .insert(teamInvitations)
        .values({
          teamId: formingTeam!.id,
          invitedByUserId: captain.id,
          invitedEmail: `${person.username}@example.test`,
          targetUserId: person.id,
          tokenHash: hashToken(`token-${uniqueSuffix()}`),
          status: "pending",
          expiresAt: REGISTRATION_END,
        })
        .returning({ id: teamInvitations.id });
      const acceptRefusal = await refusalOf(
        acceptTeamInvitationForUser(invitation!.id, person.id, tx as never, T0),
      );
      const otherCaptain = await seedUser(tx, world.marker, "captain2");
      const [otherTeam] = await tx
        .insert(teams)
        .values({
          competitionId: world.competitionId,
          categoryId: world.cabangId,
          captainId: otherCaptain.id,
          name: "Tim lain",
          status: "forming",
        })
        .returning({ id: teams.id });
      await tx.insert(teamMemberships).values({
        teamId: otherTeam!.id,
        userId: otherCaptain.id,
        role: "captain",
        status: "active",
      });
      const inviteRefusal = await refusalOf(
        inviteTeamMember(
          otherCaptain.id,
          otherTeam!.id,
          { invitedIdentifier: person.username },
          tx as never,
          T0,
        ),
      );

      await tx.insert(teamMemberships).values({
        teamId: formingTeam!.id,
        userId: person.id,
        role: "member",
        status: "active",
      });
      const submitRefusal = await refusalOf(
        submitTeamRegistration(captain.id, world.competitionId, formingTeam!.id, tx as never, T0),
      );

      const activeRowsOfPerson = await tx
        .select({ id: competitionRegistrations.id })
        .from(competitionRegistrations)
        .where(
          and(
            eq(competitionRegistrations.studentId, person.id),
            eq(competitionRegistrations.status, "confirmed"),
          ),
        );
      const teamsOfPerson = await tx
        .select({ id: teams.id })
        .from(teams)
        .where(eq(teams.captainId, person.id));
      expect({
        individualRefusal,
        teamRefusal,
        acceptRefusal,
        inviteRefusal,
        submitRefusal,
        activeRows: activeRowsOfPerson.length,
        teamsCreated: teamsOfPerson.length,
        barred: await isRemovedFromCompetition(tx, person.id, world.competitionId),
      }).toEqual({
        individualRefusal: { code: "registration_removed_by_host", status: 403 },
        teamRefusal: { code: "registration_removed_by_host", status: 403 },
        acceptRefusal: { code: "registration_removed_by_host", status: 403 },
        inviteRefusal: { code: "team_invitee_removed_by_host", status: 409 },
        submitRefusal: { code: "team_member_removed_by_host", status: 403 },
        activeRows: 0,
        teamsCreated: 0,
        barred: true,
      });
    });
  });

  it("removal refuses while a transfer awaits review", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { mode: "individual", priced: true });
      const person = await registerIndividual(tx, world, "payer");
      const paymentId = await paymentIdOf(tx, person.registrationId);
      await sendProof(tx, paymentId, person.id, world.competitionId);

      const refusal = await refusalOf(
        removeParticipant(removeRequest(world, person.registrationId), tx as never),
      );

      expect({
        refusal,
        status: (await registrationOf(tx, person.registrationId)).status,
        removals: (await removalRowsOf(tx, world.competitionId)).length,
      }).toEqual({
        refusal: { code: "payment_transfer_awaiting_review", status: 409 },
        status: "confirmed",
        removals: 0,
      });
    });
  });

  it("a member removal that breaks the minimum needs the whole team", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { mode: "team", minTeamSize: 3, maxTeamSize: 4 });
      const team = await registerTeam(tx, world, 3);
      const memberRow = team.rowIdByUser.get(team.memberIds[0]!)!;

      const refusal = await refusalOf(
        removeParticipant(removeRequest(world, memberRow), tx as never),
      );
      const afterRefusal = {
        refusal,
        statuses: (
          await Promise.all([...team.rowIdByUser.values()].map((id) => registrationOf(tx, id)))
        ).map((row) => row.status),
        teamStatus: await teamStatusOf(tx, team.teamId),
        removals: (await removalRowsOf(tx, world.competitionId)).length,
      };

      const removed = await removeParticipant(
        removeRequest(world, memberRow, { confirmWholeTeam: true }),
        tx as never,
      );
      const rows = await removalRowsOf(tx, world.competitionId);
      const memberships = await membershipsOf(tx, team.teamId);

      expect(afterRefusal).toEqual({
        refusal: { code: "team_removal_needs_whole_team", status: 409 },
        statuses: ["confirmed", "confirmed", "confirmed"],
        teamStatus: "submitted",
        removals: 0,
      });
      expect({
        removedCount: removed.removedCount,
        statuses: (
          await Promise.all([...team.rowIdByUser.values()].map((id) => registrationOf(tx, id)))
        ).map((row) => row.status),
        membershipStatuses: memberships.map((membership) => membership.status),
        teamStatus: await teamStatusOf(tx, team.teamId),
        removalRows: rows.length,
        groups: new Set(rows.map((row) => row.removalGroupId)).size,
        scopes: [...new Set(rows.map((row) => row.scope))],
      }).toEqual({
        removedCount: 3,
        statuses: ["cancelled", "cancelled", "cancelled"],
        membershipStatuses: ["removed", "removed", "removed"],
        teamStatus: "cancelled",
        removalRows: 3,
        groups: 1,
        scopes: ["team"],
      });
    });
  });

  it("a captain removal hands the role over", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { mode: "team", minTeamSize: 2, maxTeamSize: 4 });
      await tx.insert(competitionRequiredDocuments).values({
        competitionId: world.competitionId,
        position: 0,
        title: "Surat izin tim",
        scope: "once_per_team",
      });
      const team = await registerTeam(tx, world, 3);
      const captainRow = team.rowIdByUser.get(team.captainId)!;
      const [newCaptainId, thirdId] = team.memberIds as [string, string];
      const newCaptainRow = team.rowIdByUser.get(newCaptainId)!;

      const refusal = await refusalOf(
        removeParticipant(removeRequest(world, captainRow), tx as never),
      );
      await removeParticipant(
        removeRequest(world, captainRow, { newCaptainUserId: newCaptainId }),
        tx as never,
      );

      const [teamRow] = await tx
        .select({ captainId: teams.captainId })
        .from(teams)
        .where(eq(teams.id, team.teamId));
      const memberships = await membershipsOf(tx, team.teamId);
      const roleOf = (userId: string) => {
        const membership = memberships.find((entry) => entry.userId === userId);
        return membership ? `${membership.role}:${membership.status}` : null;
      };
      const [documentRequest] = await tx
        .select({ registrationId: competitionDocumentRequests.registrationId })
        .from(competitionDocumentRequests)
        .where(inArray(competitionDocumentRequests.registrationId, [...team.rowIdByUser.values()]));
      const recipients = enqueueSpies.enqueueTeamCaptainChanged.mock.calls.map(
        ([payload]) => payload.recipientUserId,
      );
      expect({
        refusal,
        captainId: teamRow!.captainId,
        roles: [roleOf(team.captainId), roleOf(newCaptainId), roleOf(thirdId)],
        documentOnRow: documentRequest?.registrationId,
        recipients: recipients.sort(),
        newCaptains: [
          ...new Set(
            enqueueSpies.enqueueTeamCaptainChanged.mock.calls.map(
              ([payload]) => payload.newCaptainUserId,
            ),
          ),
        ],
        removalNewCaptain: (await removalRowsOf(tx, world.competitionId))[0]?.newCaptainUserId,
      }).toEqual({
        refusal: { code: "team_removal_new_captain_required", status: 422 },
        captainId: newCaptainId,
        roles: ["member:removed", "captain:active", "member:active"],
        documentOnRow: newCaptainRow,
        recipients: [newCaptainId, thirdId].sort(),
        newCaptains: [newCaptainId],
        removalNewCaptain: newCaptainId,
      });
    });
  });

  it("a captain removal waits for an open team payment", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, {
        mode: "team",
        minTeamSize: 2,
        maxTeamSize: 4,
        priced: true,
      });
      const team = await registerTeam(tx, world, 3);
      const captainRow = team.rowIdByUser.get(team.captainId)!;

      const refusal = await refusalOf(
        removeParticipant(
          removeRequest(world, captainRow, { newCaptainUserId: team.memberIds[0] }),
          tx as never,
        ),
      );

      expect({
        refusal,
        captainStatus: (await registrationOf(tx, captainRow)).status,
        removals: (await removalRowsOf(tx, world.competitionId)).length,
      }).toEqual({
        refusal: { code: "team_removal_captain_payment_open", status: 409 },
        captainStatus: "confirmed",
        removals: 0,
      });
    });
  });

  it("the undo restores within its window", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { mode: "individual" });
      const person = await registerIndividual(tx, world, "person");
      await removeParticipant(removeRequest(world, person.registrationId), tx as never);

      const restored = await undoParticipantRemoval(
        undoRequest(world, person.registrationId),
        tx as never,
      );
      const row = await registrationOf(tx, person.registrationId);
      const [removal] = await removalRowsOf(tx, world.competitionId);
      const holdsPlaceRefusal = await refusalOf(
        createIndividualRegistration(person.id, world.competitionId, tx as never, UNDO_AT),
      );
      const secondUndo = await refusalOf(
        undoParticipantRemoval(undoRequest(world, person.registrationId), tx as never),
      );

      expect({
        restoredCount: restored.restoredCount,
        status: row.status,
        cancelledAt: row.cancelledAt,
        cancellationReason: row.cancellationReason,
        undoneAt: removal!.undoneAt,
        undoneByUserId: removal!.undoneByUserId,
        barred: await isRemovedFromCompetition(tx, person.id, world.competitionId),
        holdsPlaceRefusal,
        secondUndo,
        jobs: enqueueSpies.enqueueParticipantRemovalUndone.mock.calls,
        audit: await auditActionsOf(tx, world.institutionId),
      }).toEqual({
        restoredCount: 1,
        status: "confirmed",
        cancelledAt: null,
        cancellationReason: null,
        undoneAt: UNDO_AT,
        undoneByUserId: world.hostId,
        barred: false,
        holdsPlaceRefusal: { code: "registration_already_exists", status: 409 },
        secondUndo: { code: "participant_removal_undo_unavailable", status: 409 },
        jobs: [[{ removalId: removal!.id }]],
        audit: ["participant.removal_undone", "participant.removed"],
      });
    });
  });
});

type UndoCase = {
  title: string;
  options?: WorldOptions;
  undoAt?: Date;
  prepare?: (tx: Tx, world: World, personId: string, registrationId: string) => Promise<void>;
};

const setCompetition = async (
  tx: Tx,
  world: World,
  values: Partial<typeof competitions.$inferInsert>,
): Promise<void> => {
  await tx.update(competitions).set(values).where(eq(competitions.id, world.competitionId));
  await copyCompetitionSettingsToCabang(tx, world.competitionId);
};

const UNDO_CASES: UndoCase[] = [
  { title: "25 hours after the removal", undoAt: new Date(REMOVED_AT.getTime() + 25 * HOUR_MS) },
  {
    title: "after the registration close",
    undoAt: new Date(REMOVED_AT.getTime() + 3 * HOUR_MS),
    prepare: async (tx, world) => {
      await setCompetition(tx, world, {
        registrationEndAt: new Date(REMOVED_AT.getTime() + 2 * HOUR_MS),
      });
    },
  },
  {
    title: "the competition frozen",
    prepare: async (tx, world) => {
      await setCompetition(tx, world, { frozenAt: REMOVED_AT, frozenReason: "Pemeriksaan" });
    },
  },
  {
    title: "the competition unpublished",
    prepare: async (tx, world) => {
      await setCompetition(tx, world, { status: "draft" });
    },
  },
  {
    title: "the competition cancelled",
    prepare: async (tx, world) => {
      await setCompetition(tx, world, { cancelledAt: REMOVED_AT });
    },
  },
  {
    title: "the person's account deactivated",
    prepare: async (tx, _world, personId) => {
      await tx.update(users).set({ status: "deactivated" }).where(eq(users.id, personId));
    },
  },
  {
    title: "the person now staff of the institution",
    prepare: async (tx, world, personId) => {
      await tx.insert(institutionMemberships).values({
        institutionId: world.institutionId,
        userId: personId,
        membershipRole: "institution_staff",
        status: "active",
      });
    },
  },
  {
    title: "the place's payment expired",
    options: { priced: true },
    prepare: async (tx, _world, _personId, registrationId) => {
      const paymentId = await paymentIdOf(tx, registrationId);
      await appendPaymentEvent(
        { type: "system" },
        {
          paymentId,
          eventType: "expired",
          occurredAt: REMOVED_AT,
          idempotencyKey: mintManualExpiryEventKey({ paymentId }),
        },
        tx as never,
      );
    },
  },
];

describe.skipIf(skipWithoutDatabase)("the undo refuses outside its conditions", () => {
  it.each(UNDO_CASES)("the undo refuses: $title", async (undoCase) => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { mode: "individual", ...undoCase.options });
      const person = await registerIndividual(tx, world, "person");
      await removeParticipant(removeRequest(world, person.registrationId), tx as never);
      await undoCase.prepare?.(tx, world, person.id, person.registrationId);

      const refusal = await refusalOf(
        undoParticipantRemoval(
          undoRequest(world, person.registrationId, { now: undoCase.undoAt ?? UNDO_AT }),
          tx as never,
        ),
      );

      const [removal] = await removalRowsOf(tx, world.competitionId);
      expect({
        refusal,
        status: (await registrationOf(tx, person.registrationId)).status,
        undoneAt: removal!.undoneAt,
        audit: await auditActionsOf(tx, world.institutionId),
      }).toEqual({
        refusal: { code: "participant_removal_undo_unavailable", status: 409 },
        status: "cancelled",
        undoneAt: null,
        audit: ["participant.removed"],
      });
    });
  });

  it("the undo refuses: the team now at its maximum size", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { mode: "team", minTeamSize: 2, maxTeamSize: 3 });
      const team = await registerTeam(tx, world, 3);
      const removedRow = team.rowIdByUser.get(team.memberIds[0]!)!;
      await removeParticipant(removeRequest(world, removedRow), tx as never);

      const newcomer = await seedUser(tx, world.marker, "newcomer");
      const invitation = await inviteTeamMember(
        team.captainId,
        team.teamId,
        { invitedIdentifier: newcomer.username },
        tx as never,
        REMOVED_AT,
      );
      await acceptTeamInvitationForUser(
        invitation.id,
        newcomer.id,
        tx as never,
        new Date(REMOVED_AT.getTime() + 30 * 60 * 1000),
      );

      const refusal = await refusalOf(
        undoParticipantRemoval(undoRequest(world, removedRow), tx as never),
      );

      expect({
        refusal,
        status: (await registrationOf(tx, removedRow)).status,
        activeMembers: (await membershipsOf(tx, team.teamId)).filter((m) => m.status === "active")
          .length,
      }).toEqual({
        refusal: { code: "participant_removal_undo_unavailable", status: 409 },
        status: "cancelled",
        activeMembers: 3,
      });
    });
  });
});

const DAY_MS = 24 * HOUR_MS;
const CLOSE_AN_HOUR_BEFORE_REMOVAL = new Date(REMOVED_AT.getTime() - HOUR_MS);

const readCompetition = async (tx: Tx, competitionId: string) => {
  const [row] = await tx
    .select(PUBLIC_COMPETITION_COLUMNS)
    .from(competitions)
    .where(eq(competitions.id, competitionId));
  return row!;
};

describe.skipIf(skipWithoutDatabase)("a removal and the minimum of participants", () => {
  it("a removal before the close records no confirmation", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { mode: "individual" });
      const first = await registerIndividual(tx, world, "first");
      await registerIndividual(tx, world, "second");
      await setCompetition(tx, world, { minimumParticipantEntries: 2 });

      await removeParticipant(removeRequest(world, first.registrationId), tx as never);

      const competition = await readCompetition(tx, world.competitionId);
      expect(competition.participationConfirmedAt).toBeNull();
    });
  });
});

type LiveAndEarlierRows = {
  team: SeededTeam;
  earlierRowIdByUser: Map<string, string>;
  liveRowIdByUser: Map<string, string>;
};

// A team that registered, withdrew and registered again before the close, so each member holds a
// cancelled row from the first registration and a live row from the second.
const registerTeamAfterAWithdrawal = async (tx: Tx, world: World): Promise<LiveAndEarlierRows> => {
  const team = await registerTeam(tx, world, 3);
  await cancelTeamRegistration(
    team.captainId,
    world.competitionId,
    team.teamId,
    "Berhalangan",
    tx as never,
    T0,
  );
  const resubmitted = await submitTeamRegistration(
    team.captainId,
    world.competitionId,
    team.teamId,
    tx as never,
    T0,
  );
  return {
    team,
    earlierRowIdByUser: team.rowIdByUser,
    liveRowIdByUser: new Map(resubmitted.registrations.map((row) => [row.studentId, row.id])),
  };
};

const attachFileToRequest = async (tx: Tx, requestId: string): Promise<void> => {
  await tx.insert(competitionDocumentRequestFiles).values({
    requestId,
    r2Key: `registration-documents/test/${requestId}/${uniqueSuffix()}`,
    originalFileName: "surat.pdf",
    fileSizeBytes: 100,
    contentType: "application/pdf",
  });
  await tx
    .update(competitionDocumentRequests)
    .set({ status: "submitted", submittedAt: T0 })
    .where(eq(competitionDocumentRequests.id, requestId));
};

const SURAT_TUGAS = "Surat tugas";

describe.skipIf(skipWithoutDatabase)(
  "a captain removal after a withdrawal and a new registration",
  () => {
    it("a captain removal moves the live team document, not one from an earlier registration", async () => {
      await inRollback(async (tx) => {
        const world = await seedWorld(tx, { mode: "team", minTeamSize: 2, maxTeamSize: 4 });
        await tx.insert(competitionRequiredDocuments).values({
          competitionId: world.competitionId,
          position: 0,
          title: SURAT_TUGAS,
          scope: "once_per_team",
        });
        const { team, earlierRowIdByUser, liveRowIdByUser } = await registerTeamAfterAWithdrawal(
          tx,
          world,
        );
        const [budiId] = team.memberIds as [string, string];
        const earlierCaptainRow = earlierRowIdByUser.get(team.captainId)!;
        const liveCaptainRow = liveRowIdByUser.get(team.captainId)!;
        const budiLiveRow = liveRowIdByUser.get(budiId)!;
        const [earlierRequest] = await tx
          .select()
          .from(competitionDocumentRequests)
          .where(eq(competitionDocumentRequests.registrationId, earlierCaptainRow));
        const [liveRequest] = await tx
          .select()
          .from(competitionDocumentRequests)
          .where(eq(competitionDocumentRequests.registrationId, liveCaptainRow));
        await attachFileToRequest(tx, liveRequest!.id);

        await removeParticipant(
          removeRequest(world, liveCaptainRow, { newCaptainUserId: budiId }),
          tx as never,
        );

        const requestsNow = await tx
          .select()
          .from(competitionDocumentRequests)
          .where(
            inArray(competitionDocumentRequests.registrationId, [
              earlierCaptainRow,
              liveCaptainRow,
              budiLiveRow,
            ]),
          );
        const withAndisFile = requestsNow.find((request) => request.id === liveRequest!.id)!;
        const fromEarlierRegistration = requestsNow.find(
          (request) => request.id === earlierRequest!.id,
        )!;
        const openOnBudisLiveRow = requestsNow.filter(
          (request) =>
            request.registrationId === budiLiveRow &&
            request.title === SURAT_TUGAS &&
            (request.status === "requested" || request.status === "submitted"),
        );
        expect({
          withAndisFile: {
            registrationId: withAndisFile.registrationId,
            status: withAndisFile.status,
            files: (
              await tx
                .select()
                .from(competitionDocumentRequestFiles)
                .where(eq(competitionDocumentRequestFiles.requestId, withAndisFile.id))
            ).length,
          },
          fromEarlierRegistration: {
            registrationId: fromEarlierRegistration.registrationId,
            status: fromEarlierRegistration.status,
          },
          openOnBudisLiveRow: openOnBudisLiveRow.length,
        }).toEqual({
          withAndisFile: { registrationId: budiLiveRow, status: "submitted", files: 1 },
          fromEarlierRegistration: { registrationId: earlierCaptainRow, status: "requested" },
          openOnBudisLiveRow: 1,
        });
      });
    });
  },
);

describe.skipIf(skipWithoutDatabase)("the undo of a removal and who runs the competition", () => {
  it("the undo refuses a host who holds a place", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { mode: "individual" });
      const person = await registerIndividual(tx, world, "person");
      const actor = await registerIndividual(tx, world, "actor");
      await tx.insert(institutionMemberships).values({
        institutionId: world.institutionId,
        userId: actor.id,
        membershipRole: "institution_staff",
        status: "active",
      });
      await removeParticipant(removeRequest(world, person.registrationId), tx as never);

      const refusal = await refusalOf(
        undoParticipantRemoval(
          undoRequest(world, person.registrationId, { actorUserId: actor.id }),
          tx as never,
        ),
      );

      const [removal] = await removalRowsOf(tx, world.competitionId);
      expect({
        refusal,
        undoneAt: removal!.undoneAt,
        status: (await registrationOf(tx, person.registrationId)).status,
      }).toEqual({
        refusal: { code: "participant_removal_host_participant", status: 403 },
        undoneAt: null,
        status: "cancelled",
      });
    });
  });
});

describe.skipIf(skipWithoutDatabase)("a removal after the registration close stays final", () => {
  it("a removal after the close stays final when the close moves later", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { mode: "individual" });
      const removedBeforeClose = await registerIndividual(tx, world, "before");
      const removedAfterClose = await registerIndividual(tx, world, "after");
      const eventStartAt = new Date(REMOVED_AT.getTime() + 2 * DAY_MS);
      await setCompetition(tx, world, {
        registrationEndAt: new Date(REMOVED_AT.getTime() + HOUR_MS),
        eventStartAt,
      });
      await removeParticipant(removeRequest(world, removedBeforeClose.registrationId), tx as never);
      await setCompetition(tx, world, { registrationEndAt: CLOSE_AN_HOUR_BEFORE_REMOVAL });
      await removeParticipant(removeRequest(world, removedAfterClose.registrationId), tx as never);
      await setCompetition(tx, world, {
        registrationEndAt: new Date(REMOVED_AT.getTime() + DAY_MS),
      });

      const refusal = await refusalOf(
        undoParticipantRemoval(undoRequest(world, removedAfterClose.registrationId), tx as never),
      );
      const panel = await getParticipantRemovalPanelData(
        {
          institutionId: world.institutionId,
          actorUserId: world.hostId,
          competitionId: world.competitionId,
          registrationId: removedAfterClose.registrationId,
          now: UNDO_AT,
        },
        tx as never,
      );

      const rows = await removalRowsOf(tx, world.competitionId);
      const flagOf = (registrationId: string) =>
        rows.find((row) => row.registrationId === registrationId)!.removedAfterRegistrationClose;
      expect({
        refusal,
        canUndo: panel.kind === "removed" ? panel.canUndo : null,
        flagAfterClose: flagOf(removedAfterClose.registrationId),
        flagBeforeClose: flagOf(removedBeforeClose.registrationId),
      }).toEqual({
        refusal: { code: "participant_removal_undo_unavailable", status: 409 },
        canUndo: false,
        flagAfterClose: true,
        flagBeforeClose: false,
      });
    });
  });
});

describe.skipIf(skipWithoutDatabase)("removal is tenant-scoped", () => {
  it("removal is tenant-scoped", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { mode: "individual" });
      const other = await seedWorld(tx, { mode: "individual" });
      const person = await registerIndividual(tx, world, "person");

      const removeRefusal = await refusalOf(
        removeParticipant(
          removeRequest(world, person.registrationId, {
            actorUserId: other.hostId,
            institutionId: other.institutionId,
          }),
          tx as never,
        ),
      );
      const afterRemoveRefusal = {
        removeRefusal,
        status: (await registrationOf(tx, person.registrationId)).status,
        removals: (await removalRowsOf(tx, world.competitionId)).length,
        audit: [
          ...(await auditActionsOf(tx, world.institutionId)),
          ...(await auditActionsOf(tx, other.institutionId)),
        ],
      };
      expect(afterRemoveRefusal).toEqual({
        removeRefusal: { code: "participant_removal_not_found", status: 404 },
        status: "confirmed",
        removals: 0,
        audit: [],
      });

      await removeParticipant(removeRequest(world, person.registrationId), tx as never);
      const undoRefusal = await refusalOf(
        undoParticipantRemoval(
          undoRequest(world, person.registrationId, {
            actorUserId: other.hostId,
            institutionId: other.institutionId,
          }),
          tx as never,
        ),
      );

      const [removal] = await removalRowsOf(tx, world.competitionId);
      expect({
        undoRefusal,
        status: (await registrationOf(tx, person.registrationId)).status,
        undoneAt: removal!.undoneAt,
        audit: [
          ...(await auditActionsOf(tx, world.institutionId)),
          ...(await auditActionsOf(tx, other.institutionId)),
        ],
      }).toEqual({
        undoRefusal: { code: "participant_removal_not_found", status: 404 },
        status: "cancelled",
        undoneAt: null,
        audit: ["participant.removed"],
      });
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the window of a removal", () => {
  it("removal closes at the event start and while frozen", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { mode: "individual" });
      const person = await registerIndividual(tx, world, "person");

      const afterStart = await refusalOf(
        removeParticipant(
          removeRequest(world, person.registrationId, {
            now: new Date(EVENT_START.getTime() + 60 * 1000),
          }),
          tx as never,
        ),
      );
      await setCompetition(tx, world, { frozenAt: T0, frozenReason: "Pemeriksaan" });
      const whileFrozen = await refusalOf(
        removeParticipant(removeRequest(world, person.registrationId), tx as never),
      );

      expect({
        afterStart,
        whileFrozen,
        status: (await registrationOf(tx, person.registrationId)).status,
      }).toEqual({
        afterStart: { code: "participant_removal_closed", status: 409 },
        whileFrozen: { code: "participant_removal_unavailable", status: 409 },
        status: "confirmed",
      });
    });
  });
});

const noticeBodyOf = async (
  tx: Tx,
  removalId: string,
  includePaymentSentence: boolean,
  userId: string,
) => {
  deliveryState.database = tx;
  try {
    await processParticipantRemovedJob({
      id: "job-removed",
      data: { removalId, includePaymentSentence },
    } as never);
  } finally {
    deliveryState.database = null;
  }
  const [notice] = await tx
    .select({ body: notifications.body, type: notifications.type })
    .from(notifications)
    .where(eq(notifications.userId, userId));
  return notice;
};

describe.skipIf(skipWithoutDatabase)("the refund sentence", () => {
  it("the refund sentence goes only to the payer of a paid place", async () => {
    await inRollback(async (tx) => {
      const individualWorld = await seedWorld(tx, { mode: "individual", priced: true });
      const payer = await registerIndividual(tx, individualWorld, "payer");
      const payerPaymentId = await paymentIdOf(tx, payer.registrationId);
      const payerProofId = await sendProof(
        tx,
        payerPaymentId,
        payer.id,
        individualWorld.competitionId,
      );
      await verifyManualPaymentProof(
        individualWorld.institutionId,
        individualWorld.hostId,
        payerProofId,
        tx as never,
        T0,
      );
      await removeParticipant(removeRequest(individualWorld, payer.registrationId), tx as never);
      const [payerCall] = enqueueSpies.enqueueParticipantRemoved.mock.calls.map(
        ([payload]) => payload,
      );
      const payerNotice = await noticeBodyOf(
        tx,
        payerCall.removalId,
        payerCall.includePaymentSentence,
        payer.id,
      );

      enqueueSpies.enqueueParticipantRemoved.mockClear();
      const teamWorld = await seedWorld(tx, {
        mode: "team",
        minTeamSize: 2,
        maxTeamSize: 4,
        priced: true,
      });
      const team = await registerTeam(tx, teamWorld, 3);
      const captainPaymentId = await paymentIdOf(tx, team.rowIdByUser.get(team.captainId)!);
      const teamProofId = await sendProof(
        tx,
        captainPaymentId,
        team.captainId,
        teamWorld.competitionId,
      );
      await verifyManualPaymentProof(
        teamWorld.institutionId,
        teamWorld.hostId,
        teamProofId,
        tx as never,
        T0,
      );
      const memberId = team.memberIds[0]!;
      await removeParticipant(
        removeRequest(teamWorld, team.rowIdByUser.get(memberId)!),
        tx as never,
      );
      const [memberCall] = enqueueSpies.enqueueParticipantRemoved.mock.calls.map(
        ([payload]) => payload,
      );
      const memberNotice = await noticeBodyOf(
        tx,
        memberCall.removalId,
        memberCall.includePaymentSentence,
        memberId,
      );

      const [teamCompetition] = await tx
        .select({ title: competitions.title })
        .from(competitions)
        .where(eq(competitions.id, teamWorld.competitionId));
      expect(payerCall.includePaymentSentence).toBe(true);
      expect(payerNotice?.type).toBe("participant_removed");
      expect(payerNotice?.body).toContain(`Alasan: ${REASON}`);
      expect(payerNotice?.body).toContain(
        "Pembayaran Anda ada pada penyelenggara, bukan pada Lombakita. Hubungi penyelenggara untuk pengembalian dana.",
      );
      expect(memberCall.includePaymentSentence).toBe(false);
      expect(memberNotice?.body).toBe(
        `Penyelenggara menghapus Anda dari ${teamCompetition!.title}. Alasan: ${REASON}`,
      );
    });
  });
});

const runUndoNoticeJob = async (tx: Tx, removalId: string) => {
  deliveryState.database = tx;
  try {
    await processParticipantRemovalUndoneJob({
      id: "job-undone",
      data: { removalId },
    } as never);
  } finally {
    deliveryState.database = null;
  }
};

const noticesOfTypeFor = (tx: Tx, userId: string, type: string) =>
  tx
    .select({ id: notifications.id, registrationId: notifications.registrationId })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.type, type)));

const inboxNotificationsOf = async (tx: Tx, userId: string): Promise<InboxNotificationItem[]> => {
  const items = await listUserInbox(userId, tx as never, UNDO_AT);
  return items.filter((item): item is InboxNotificationItem => item.kind === "notification");
};

describe.skipIf(skipWithoutDatabase)("the undo notice of a removal", () => {
  it("the undo notice points at the restored registration", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { mode: "individual" });
      const person = await registerIndividual(tx, world, "person");
      await removeParticipant(removeRequest(world, person.registrationId), tx as never);
      await undoParticipantRemoval(undoRequest(world, person.registrationId), tx as never);
      const [removal] = await removalRowsOf(tx, world.competitionId);

      await runUndoNoticeJob(tx, removal!.id);

      const notices = await noticesOfTypeFor(tx, person.id, "participant_removal_undone");
      expect(notices).toHaveLength(1);
      expect(notices[0]!.registrationId).toBe(person.registrationId);
    });
  });

  it("the undo notice of a team member points at that member's own row", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { mode: "team", minTeamSize: 2, maxTeamSize: 4 });
      const team = await registerTeam(tx, world, 3);
      const memberId = team.memberIds[0]!;
      const memberRow = team.rowIdByUser.get(memberId)!;
      await removeParticipant(removeRequest(world, memberRow), tx as never);
      await undoParticipantRemoval(undoRequest(world, memberRow), tx as never);
      const [removal] = await removalRowsOf(tx, world.competitionId);

      await runUndoNoticeJob(tx, removal!.id);

      const memberNotices = await noticesOfTypeFor(tx, memberId, "participant_removal_undone");
      const captainNotices = await noticesOfTypeFor(
        tx,
        team.captainId,
        "participant_removal_undone",
      );
      expect(memberNotices.map((notice) => notice.registrationId)).toEqual([memberRow]);
      expect(captainNotices).toHaveLength(0);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the inbox link of a notice against the real database", () => {
  it("an individual's own registration gives a link", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { mode: "individual" });
      const person = await registerIndividual(tx, world, "person");
      await removeParticipant(removeRequest(world, person.registrationId), tx as never);
      await undoParticipantRemoval(undoRequest(world, person.registrationId), tx as never);
      const [removal] = await removalRowsOf(tx, world.competitionId);
      await runUndoNoticeJob(tx, removal!.id);

      const items = await inboxNotificationsOf(tx, person.id);

      expect(items.map((item) => item.linkHref)).toEqual([
        `/candidate-dashboard/registrations/${person.registrationId}`,
      ]);
    });
  });

  it("an active team member gets a link", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { mode: "team", minTeamSize: 2, maxTeamSize: 4 });
      const team = await registerTeam(tx, world, 3);
      const memberId = team.memberIds[0]!;
      const memberRow = team.rowIdByUser.get(memberId)!;
      await writeNotification(tx, memberId, "payment_outcome", "Judul", "Isi", {
        kind: "registration",
        registrationId: memberRow,
      });

      const items = await inboxNotificationsOf(tx, memberId);

      expect(items.map((item) => item.linkHref)).toEqual([
        `/candidate-dashboard/registrations/${memberRow}`,
      ]);
    });
  });

  it("a removed team member gets none", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { mode: "team", minTeamSize: 2, maxTeamSize: 4 });
      const team = await registerTeam(tx, world, 3);
      const memberId = team.memberIds[0]!;
      await removeParticipant(removeRequest(world, team.rowIdByUser.get(memberId)!), tx as never);
      const [removedCall] = enqueueSpies.enqueueParticipantRemoved.mock.calls.map(
        ([payload]) => payload,
      );
      await noticeBodyOf(tx, removedCall.removalId, removedCall.includePaymentSentence, memberId);

      const items = await inboxNotificationsOf(tx, memberId);

      expect(items.map((item) => [item.type, item.linkHref])).toEqual([
        ["participant_removed", null],
      ]);
    });
  });

  it("a deleted lomba gives none", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { mode: "individual" });
      const person = await registerIndividual(tx, world, "person");
      await writeNotification(tx, person.id, "payment_outcome", "Judul", "Isi", {
        kind: "registration",
        registrationId: person.registrationId,
      });
      await tx
        .update(competitions)
        .set({ deletedAt: UNDO_AT })
        .where(eq(competitions.id, world.competitionId));

      const items = await inboxNotificationsOf(tx, person.id);

      expect(items.map((item) => item.linkHref)).toEqual([null]);
    });
  });

  it("a notice without a registration gives none", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { mode: "individual" });
      const person = await registerIndividual(tx, world, "person");
      await writeNotification(tx, person.id, "payment_outcome", "Judul", "Isi");

      const items = await inboxNotificationsOf(tx, person.id);

      expect(items.map((item) => item.linkHref)).toEqual([null]);
    });
  });

  it("another user's registration gives none and another user's notice is not listed", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { mode: "individual" });
      const personA = await registerIndividual(tx, world, "persona");
      const personB = await registerIndividual(tx, world, "personb");
      // The one hand-built row: the writer refuses a registration that is not the recipient's.
      await tx.insert(notifications).values({
        userId: personA.id,
        type: "payment_outcome",
        title: "Catatan A",
        body: "Isi A",
        registrationId: personB.registrationId,
      });
      await writeNotification(tx, personB.id, "payment_outcome", "Catatan B", "Isi B", {
        kind: "registration",
        registrationId: personB.registrationId,
      });

      const itemsOfA = await inboxNotificationsOf(tx, personA.id);
      const itemsOfB = await inboxNotificationsOf(tx, personB.id);

      expect(itemsOfA.map((item) => [item.title, item.linkHref])).toEqual([["Catatan A", null]]);
      expect(itemsOfB.map((item) => [item.title, item.linkHref])).toEqual([
        ["Catatan B", `/candidate-dashboard/registrations/${personB.registrationId}`],
      ]);
    });
  });
});

// ─── The order of a removal and a proof submission ────────────────────────────────────────────
//
// Committed rows and two connections, because one connection cannot block on itself. A third
// connection holds the payment's anchor row so each racer is parked before either may continue.

const RACE_MARKER = "rmvrace";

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

const awaitBlockedBy = async (waiterPid: number, holderPid: number, what: string) => {
  const deadline = Date.now() + 5_000;
  let lastSeen: number[] = [];
  while (Date.now() < deadline) {
    lastSeen = await transitiveBlockersOf(waiterPid);
    if (lastSeen.includes(holderPid)) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(
    `${what} never queued behind the barrier. Its blockers were [${lastSeen.join(", ")}] and never ` +
      `included ${holderPid}. A lock this test expects the operation to take is missing.`,
  );
};

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

const settle = <T>(work: Promise<T>): Promise<Settled<T>> =>
  work.then(
    (value) => ({ ok: true as const, value }),
    (error) => ({ ok: false as const, error }),
  );

const purgeRaceRows = async (): Promise<void> => {
  const slug = `${RACE_MARKER}-%`;
  const username = `${RACE_MARKER}_%`;
  const registrationsOfMarked = `(select r.id from competition_registrations r
    join competitions c on c.id = r.competition_id where c.slug like '${slug}')`;
  const paymentsOfMarked = `(select p.id from finance_payments p
    where p.competition_registration_id in ${registrationsOfMarked})`;

  for (const statement of [
    `delete from finance_manual_payment_proof_attempts where competition_id in (select id from competitions where slug like '${slug}')`,
    `delete from finance_manual_payment_proofs where competition_id in (select id from competitions where slug like '${slug}')`,
    `delete from finance_payment_events where payment_id in ${paymentsOfMarked}`,
    `delete from finance_payment_instruction_snapshots where payment_id in ${paymentsOfMarked}`,
    `delete from finance_fee_accruals where payment_id in ${paymentsOfMarked}`,
    `delete from finance_payments where id in ${paymentsOfMarked}`,
    `delete from competition_registrations where id in ${registrationsOfMarked}`,
    `delete from competitions where slug like '${slug}'`,
    `delete from finance_fee_rules where institution_id in (select id from institutions where slug like '${slug}')`,
    `delete from institution_payment_instructions where institution_id in (select id from institutions where slug like '${slug}')`,
    `delete from institution_memberships where institution_id in (select id from institutions where slug like '${slug}')`,
    `delete from institutions where slug like '${slug}'`,
    `delete from users where username like '${username}'`,
  ]) {
    await control.sql.unsafe(statement);
  }
};

const countRaceSurvivors = async (): Promise<Record<string, number>> => {
  const rows = await control.sql<{ table_name: string; count: string }[]>`
    select 'competitions' as table_name, count(*) as count from competitions where slug like ${`${RACE_MARKER}-%`}
    union all select 'institutions', count(*) from institutions where slug like ${`${RACE_MARKER}-%`}
    union all select 'users', count(*) from users where username like ${`${RACE_MARKER}_%`}`;
  return Object.fromEntries(rows.map((row) => [row.table_name, Number(row.count)]));
};

const purgeOnSignal = () => {
  void purgeRaceRows().catch(() => undefined);
};

type RaceOrder = "proof first" | "removal first";

const runRace = async (order: RaceOrder) => {
  const world = await seedWorld(control.db as unknown as Tx, {
    marker: RACE_MARKER,
    mode: "individual",
    priced: true,
  });
  const person = await registerIndividual(control.db as unknown as Tx, world, "payer");
  const paymentId = await paymentIdOf(control.db as unknown as Tx, person.registrationId);

  const proof = (connection: Connection) =>
    submitManualPaymentProof(
      {
        paymentId,
        submittedByUserId: person.id,
        r2Key: `payment-proofs/${world.competitionId}/${paymentId}/${randomUUID()}`,
        originalFileName: "bukti.jpg",
      },
      connection.db as never,
    );
  const removal = (connection: Connection) =>
    removeParticipant(removeRequest(world, person.registrationId), connection.db as never);

  // Read before the racers start: a racer's connection is busy for as long as it is parked.
  const barrierPid = await backendPidOf(barrier);
  const racerOnePid = await backendPidOf(racerOne);
  const racerTwoPid = await backendPidOf(racerTwo);
  let allowRelease!: () => void;
  const released = new Promise<void>((resolve) => (allowRelease = resolve));
  let markAcquired!: () => void;
  const acquired = new Promise<void>((resolve) => (markAcquired = resolve));
  const holding = barrier.sql.begin(async (tx) => {
    await tx.unsafe("select id from competition_registrations where id = $1 for update", [
      person.registrationId,
    ]);
    markAcquired();
    await released;
  });
  await Promise.race([
    acquired,
    holding.then(() => {
      throw new Error("the barrier ended before it took the registration row");
    }),
  ]);

  const racers: Promise<Settled<unknown>>[] = [];
  try {
    const firstWork = () => (order === "proof first" ? proof(racerOne) : removal(racerOne));
    const secondWork = () => (order === "proof first" ? removal(racerTwo) : proof(racerTwo));
    racers.push(settle<unknown>(firstWork()));
    await awaitBlockedBy(racerOnePid, barrierPid, "the first racer");
    racers.push(settle<unknown>(secondWork()));
    await awaitBlockedBy(racerTwoPid, barrierPid, "the second racer");
  } finally {
    allowRelease();
    await holding.catch(() => undefined);
    // A racer still parked would commit into the teardown that follows a failing assertion.
    await Promise.all(racers);
  }
  const [first, second] = await Promise.all(racers);

  const [proofRows] = await control.sql<{ count: string }[]>`
    select count(*) as count from finance_manual_payment_proofs where payment_id = ${paymentId}`;
  const [registration] = await control.sql<{ status: string }[]>`
    select status from competition_registrations where id = ${person.registrationId}`;

  return {
    removal: order === "proof first" ? second! : first!,
    proof: order === "proof first" ? first! : second!,
    proofCount: Number(proofRows!.count),
    registrationStatus: registration!.status,
  };
};

describe.skipIf(skipWithoutDatabase)("removal and a proof submission are ordered", () => {
  beforeAll(async () => {
    control = openConnection();
    barrier = openConnection();
    racerOne = openConnection();
    racerTwo = openConnection();
    await control.sql.unsafe("set lock_timeout = '10s'");
    await purgeRaceRows();
    process.on("SIGINT", purgeOnSignal);
    process.on("SIGTERM", purgeOnSignal);
  });

  afterEach(async () => {
    await purgeRaceRows();
    expect(await countRaceSurvivors()).toEqual({ competitions: 0, institutions: 0, users: 0 });
  });

  afterAll(async () => {
    process.off("SIGINT", purgeOnSignal);
    process.off("SIGTERM", purgeOnSignal);
    await purgeRaceRows();
    await Promise.all([control, barrier, racerOne, racerTwo].map((entry) => entry.sql.end()));
  });

  it("the proof lands first and the removal refuses", async () => {
    const outcome = await runRace("proof first");

    expect({
      proofLanded: outcome.proof.ok,
      removalRefusal: outcome.removal.ok
        ? null
        : (outcome.removal.error as ParticipantRemovalError).code,
      proofCount: outcome.proofCount,
      registrationStatus: outcome.registrationStatus,
    }).toEqual({
      proofLanded: true,
      removalRefusal: "payment_transfer_awaiting_review",
      proofCount: 1,
      registrationStatus: "confirmed",
    });
  });

  it("the removal lands first and the proof submission refuses", async () => {
    const outcome = await runRace("removal first");

    expect({
      removalLanded: outcome.removal.ok,
      proofLanded: outcome.proof.ok,
      proofCount: outcome.proofCount,
      registrationStatus: outcome.registrationStatus,
    }).toEqual({
      removalLanded: true,
      proofLanded: false,
      proofCount: 0,
      registrationStatus: "cancelled",
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the staff log of removals", () => {
  it("the staff log reads 100 rows a page, newest first", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { mode: "individual" });
      const rowCount = PARTICIPANT_REMOVAL_LOG_PAGE_SIZE + 1;
      await tx.insert(competitionParticipantRemovals).values(
        Array.from({ length: rowCount }, (_, index) => ({
          removalGroupId: `group_${index}`,
          competitionId: world.competitionId,
          removedUserName: `Peserta ${index}`,
          previousStatus: "confirmed" as const,
          reason: REASON,
          scope: "participant" as const,
          removedAt: new Date(T0.getTime() + index * HOUR_MS),
        })),
      );

      const first = await listParticipantRemovals(
        { competitionId: world.competitionId, page: 1 },
        tx as never,
      );
      const second = await listParticipantRemovals(
        { competitionId: world.competitionId, page: 2 },
        tx as never,
      );

      expect({
        firstCount: first.removals.length,
        firstNewest: first.removals[0]?.participantName,
        firstHasMore: first.hasMore,
        secondNames: second.removals.map((entry) => entry.participantName),
        secondHasMore: second.hasMore,
      }).toEqual({
        firstCount: PARTICIPANT_REMOVAL_LOG_PAGE_SIZE,
        firstNewest: "Peserta 100",
        firstHasMore: true,
        secondNames: ["Peserta 0"],
        secondHasMore: false,
      });
    });
  });

  it("the staff log names the new captain of a hand-over", async () => {
    await inRollback(async (tx) => {
      const teamWorld = await seedWorld(tx, { mode: "team", minTeamSize: 2, maxTeamSize: 4 });
      const team = await registerTeam(tx, teamWorld, 3);
      const captainRow = team.rowIdByUser.get(team.captainId)!;
      const budiId = team.memberIds[0]!;
      await tx.insert(userProfiles).values({ userId: budiId, displayName: "Budi Santoso" });
      const individualWorld = await seedWorld(tx, { mode: "individual" });
      const person = await registerIndividual(tx, individualWorld, "person");

      await removeParticipant(
        removeRequest(teamWorld, captainRow, { newCaptainUserId: budiId }),
        tx as never,
      );
      await removeParticipant(removeRequest(individualWorld, person.registrationId), tx as never);

      const newCaptainNameOf = async (competitionId: string) => {
        const { removals } = await listParticipantRemovals({ competitionId, page: 1 }, tx as never);
        return removals[0]?.newCaptainName;
      };
      expect({
        handOver: await newCaptainNameOf(teamWorld.competitionId),
        individual: await newCaptainNameOf(individualWorld.competitionId),
      }).toEqual({ handOver: "Budi Santoso", individual: null });
    });
  });

  it("the staff log of one competition holds only that competition's removals", async () => {
    await inRollback(async (tx) => {
      const firstWorld = await seedWorld(tx, { mode: "individual" });
      const firstPerson = await registerIndividual(tx, firstWorld, "first");
      await tx.insert(userProfiles).values({ userId: firstPerson.id, displayName: "Rina Pertama" });
      const secondWorld = await seedWorld(tx, { mode: "individual" });
      const secondPerson = await registerIndividual(tx, secondWorld, "second");
      await tx.insert(userProfiles).values({ userId: secondPerson.id, displayName: "Andi Kedua" });
      await removeParticipant(removeRequest(firstWorld, firstPerson.registrationId), tx as never);
      await removeParticipant(removeRequest(secondWorld, secondPerson.registrationId), tx as never);

      const first = await listParticipantRemovals(
        { competitionId: firstWorld.competitionId, page: 1 },
        tx as never,
      );
      const second = await listParticipantRemovals(
        { competitionId: secondWorld.competitionId, page: 1 },
        tx as never,
      );
      const unknown = await listParticipantRemovals(
        { competitionId: "unknown_competition", page: 1 },
        tx as never,
      );

      expect({
        first: first.removals.map((entry) => [entry.competitionId, entry.participantName]),
        firstHasMore: first.hasMore,
        second: second.removals.map((entry) => [entry.competitionId, entry.participantName]),
        unknown: unknown.removals,
        unknownHasMore: unknown.hasMore,
      }).toEqual({
        first: [[firstWorld.competitionId, "Rina Pertama"]],
        firstHasMore: false,
        second: [[secondWorld.competitionId, "Andi Kedua"]],
        unknown: [],
        unknownHasMore: false,
      });
    });
  });
});

const NARROWS_NOTHING: AuditLogQuery = {
  eventType: "",
  actorUserId: "",
  fromInclusive: null,
  toExclusive: null,
  text: "",
  eventTypesNamedByText: [],
  actorNamesNamedByText: [],
};

const auditLogPageOf = (tx: Tx, world: World) =>
  listAuditLogPage(
    world.institutionId,
    world.hostId,
    NARROWS_NOTHING,
    { limit: 50, offset: 0 },
    tx as never,
  );

const competitionTitleOf = async (tx: Tx, competitionId: string): Promise<string> => {
  const [row] = await tx
    .select({ title: competitions.title })
    .from(competitions)
    .where(eq(competitions.id, competitionId));
  return row!.title;
};

describe.skipIf(skipWithoutDatabase)("the audit log names the removed participant", () => {
  it("an individual's removal and its undo name the person and the lomba, for the old row too", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { mode: "individual" });
      const person = await registerIndividual(tx, world, "person");
      await tx.insert(userProfiles).values({ userId: person.id, displayName: "Rina Pertama" });
      await removeParticipant(removeRequest(world, person.registrationId), tx as never);
      await undoParticipantRemoval(undoRequest(world, person.registrationId), tx as never);

      const { rows } = await auditLogPageOf(tx, world);

      const title = await competitionTitleOf(tx, world.competitionId);
      expect(rows.map((row) => [row.eventType, row.participantRemoval]).sort()).toEqual([
        ["participant.removal_undone", { removedNames: ["Rina Pertama"], competitionTitle: title }],
        ["participant.removed", { removedNames: ["Rina Pertama"], competitionTitle: title }],
      ]);
    });
  });

  it("a team of three removed as a whole gives one audit row naming all three, one row in the page and a total of 1", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { mode: "team", minTeamSize: 3, maxTeamSize: 4 });
      const team = await registerTeam(tx, world, 3);
      const names = ["Citra", "Andi", "Bela"];
      for (const [index, userId] of [...team.usernames.keys()].entries()) {
        await tx.insert(userProfiles).values({ userId, displayName: names[index]! });
      }
      const captainRow = team.rowIdByUser.get(team.captainId)!;
      await removeParticipant(
        removeRequest(world, captainRow, { confirmWholeTeam: true }),
        tx as never,
      );

      const { rows, total } = await auditLogPageOf(tx, world);

      expect({ rowCount: rows.length, total }).toEqual({ rowCount: 1, total: 1 });
      expect(rows[0]?.participantRemoval?.removedNames).toEqual(["Andi", "Bela", "Citra"]);
    });
  });

  it("another institution's removal group is not read", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx, { mode: "individual" });
      const otherWorld = await seedWorld(tx, { mode: "individual" });
      const otherPerson = await registerIndividual(tx, otherWorld, "other");
      const otherRemoval = await removeParticipant(
        removeRequest(otherWorld, otherPerson.registrationId),
        tx as never,
      );
      // The one hand-built row: an audit row of this institution that names another institution's group.
      await tx.insert(institutionAuditLogs).values({
        institutionId: world.institutionId,
        actorUserId: world.hostId,
        action: "participant.removed",
        metadata: {
          competitionId: world.competitionId,
          removalGroupId: otherRemoval.removalGroupId,
        },
      });

      const { rows } = await auditLogPageOf(tx, world);

      expect(rows.map((row) => row.participantRemoval)).toEqual([null]);
    });
  });
});
