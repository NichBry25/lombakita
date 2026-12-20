// @vitest-environment node

// The saved listing reminders against real rows and fixed clocks. Reposts are made and published
// through the staff service, saves through the save service, and a taken-down repost through the
// takedown service. The enqueue is spied and the claim is the real one. A row is planted directly only
// where no service in this repository makes it, and each such place says so. Every test runs in a
// transaction that is rolled back.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { logger } from "@/lib/logger";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import {
  copyCompetitionSettingsToCabang,
  plantCabangFromCompetition,
} from "@/server/testing/hosted-cabang-seed";

const dbState = vi.hoisted(() => ({ transaction: null as Database | null }));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => dbState.transaction ?? actual.getDb() };
});

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const spiedEnqueues = Object.fromEntries(
    Object.keys(actual)
      .filter((name) => name.startsWith("enqueue"))
      .map((name) => [name, vi.fn(async () => ({}))]),
  );
  return { ...actual, ...spiedEnqueues };
});

vi.mock("@/server/notifications/notification-email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/notifications/notification-email")>();
  return { ...actual, sendSavedListingReminderEmail: vi.fn(async () => undefined) };
});

import { enqueueSavedListingReminder } from "@/server/async/enqueue";
import {
  processSavedListingReminderJob,
  type SavedListingReminderJob,
} from "@/server/async/jobs/saved-listing-reminder";
import { sendSavedListingReminderEmail } from "@/server/notifications/notification-email";
import {
  createStaffRepostDraft,
  publishStaffRepost,
  takedownRepostAsStaff,
  updateRepost,
} from "@/server/reposts/repost-staff-service";
import type { RepostCabangInput } from "@/server/reposts/repost-category-fields";
import { saveCompetition } from "@/server/saved-competitions/saved-competition-service";
import { runSavedListingReminderSweep } from "@/server/saved-competitions/saved-listing-reminder-service";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

const inRollback = async (test: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("No test database");
  try {
    await db.transaction(async (tx) => {
      dbState.transaction = tx as unknown as Database;
      try {
        await test(tx as unknown as Database);
      } finally {
        dbState.transaction = null;
      }
      (tx as Tx).rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

const enqueueSpy = vi.mocked(enqueueSavedListingReminder);
const emailSpy = vi.mocked(sendSavedListingReminderEmail);

beforeEach(() => {
  vi.clearAllMocks();
  dbState.transaction = null;
});

const freshPart = (): string => randomUUID().slice(0, 8);

// 2090 keeps every close ahead of the real clock, and the sweeps below run on fixed clocks.
const at = (isoUtc: string): Date => new Date(isoUtc);

// ── Planted rows ─────────────────────────────────────────────────────────────────────────────

// Planted directly: no sign-up path creates a platform_ops account.
const seedUser = async (tx: Database, label: string, role: "platform_ops" | "candidate") => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.users)
    .values({
      email: `${label}_${suffix}@example.test`,
      username: `${label}_${suffix}`,
      role,
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row");
  return row.id;
};

const seedStaff = (tx: Database) => seedUser(tx, "reminder_staff", "platform_ops");
const seedSaver = (tx: Database) => seedUser(tx, "reminder_saver", "candidate");

type DateAndTime = { date: string; time: string | null };

const cabang = (
  title: string,
  registrationEnd: DateAndTime,
  submissionDeadline: DateAndTime | null = null,
): RepostCabangInput => ({
  title,
  registrationEnd,
  submissionDeadline,
  audience: ["umum"],
  mode: "individual",
  minTeamSize: null,
  maxTeamSize: null,
  feeState: "free",
  feeBasis: null,
  feeWaves: [],
  prizeTotalAmount: null,
  prizeFirstAmount: null,
  topics: ["design"],
  description: null,
  audienceNotStated: false,
  topicsNotStated: false,
});

const repostInput = (title: string, categories: RepostCabangInput[]) => {
  const suffix = freshPart();
  return {
    title,
    organizerDisplayName: "Himpunan Pengingat",
    sourcePlatform: "instagram" as const,
    sourceAccount: "@himpunanpengingat",
    sourceTakenOn: "2026-12-01",
    originalPostUrl: `https://instagram.com/p/reminder${suffix}`,
    registrationUrl: `https://lomba.example/reminder/${suffix}`,
    location: "online" as const,
    categories,
  };
};

// A published repost made through the staff service.
const publishRepost = async (
  tx: Database,
  staffId: string,
  title: string,
  categories: RepostCabangInput[],
): Promise<string> => {
  const draft = await createStaffRepostDraft(staffId, repostInput(title, categories), tx);
  await publishStaffRepost(staffId, draft.id, tx);
  return draft.id;
};

// Planted directly: a hosted competition has no service that makes a published row in one call. The
// shape is the one the team close check tests plant.
const seedHostedCompetition = async (tx: Database, registrationEndAt: Date) => {
  const suffix = freshPart();
  const [institution] = await tx
    .insert(schema.institutions)
    .values({
      slug: `reminder-inst-${suffix}`,
      institutionType: "company",
      displayName: `Pengingat ${suffix}`,
      verificationStatus: "verified",
    })
    .returning({ id: schema.institutions.id });
  if (!institution) throw new Error("No institution row");

  const [competition] = await tx
    .insert(schema.competitions)
    .values({
      institutionId: institution.id,
      slug: `reminder-comp-${suffix}`,
      title: `Lomba Hosted ${suffix}`,
      description: "Deskripsi lomba untuk pengujian.",
      mode: "team",
      minTeamSize: 2,
      maxTeamSize: 4,
      status: "published",
      publishedAt: new Date(),
      registrationStartAt: new Date("2090-01-01T00:00:00Z"),
      registrationEndAt,
      eventStartAt: new Date("2091-01-01T00:00:00Z"),
      eventEndAt: new Date("2091-01-02T00:00:00Z"),
      resultAnnouncementAt: new Date("2091-02-01T00:00:00Z"),
    })
    .returning({ id: schema.competitions.id });
  if (!competition) throw new Error("No competition row");
  await plantCabangFromCompetition(tx, competition.id);
  return competition.id;
};

// Planted directly: the registration services need a session and a payment setup this test does not
// build, and the reminder reads only the row and its status.
const seedOwnRegistration = async (
  tx: Database,
  competitionId: string,
  userId: string,
  status: "confirmed" | "pending_payment" | "cancelled",
) => {
  const categoryId = await plantCabangFromCompetition(tx, competitionId);
  await tx.insert(schema.competitionRegistrations).values({
    competitionId,
    categoryId,
    studentId: userId,
    registrationType: "individual",
    status,
  });
};

// Planted directly, for the reason above. The team registered through its captain's row, and the
// member joined afterwards, so the member holds a membership and no registration row of their own.
const seedRegisteredTeamWithLateMember = async (
  tx: Database,
  competitionId: string,
  captainId: string,
  lateMemberId: string,
) => {
  const categoryId = await plantCabangFromCompetition(tx, competitionId);
  const [team] = await tx
    .insert(schema.teams)
    .values({
      competitionId,
      categoryId,
      captainId,
      name: `Tim ${freshPart()}`,
      status: "submitted",
    })
    .returning({ id: schema.teams.id });
  if (!team) throw new Error("No team row");

  await tx.insert(schema.teamMemberships).values([
    { teamId: team.id, userId: captainId, role: "captain", status: "active" },
    { teamId: team.id, userId: lateMemberId, role: "member", status: "active" },
  ]);
  await tx.insert(schema.competitionRegistrations).values({
    competitionId,
    categoryId,
    studentId: captainId,
    teamId: team.id,
    registrationType: "team",
    status: "confirmed",
  });
};

const savedReminderRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.savedListingReminders)
    .where(eq(schema.savedListingReminders.competitionId, competitionId));

const enqueuedPayloads = () => enqueueSpy.mock.calls.map(([payload]) => payload);

// 23:59 WIB of a date, as the instant a date-only close is stored.
const endOfDayWibOf = (date: string): string => `${date}T16:59:00.000Z`;

describe.skipIf(skipWithoutDatabase)("saved listing reminders", () => {
  describe("a date-only repost close", () => {
    it("sends three_days at 09:00 WIB three days before the date and one_day at 09:00 WIB the day before, and nothing a minute earlier", async () => {
      await inRollback(async (tx) => {
        const staffId = await seedStaff(tx);
        const saverId = await seedSaver(tx);
        const competitionId = await publishRepost(tx, staffId, "Lomba Poster Tanggal", [
          cabang("Cabang Poster", { date: "2090-12-10", time: null }),
        ]);
        await saveCompetition(saverId, competitionId, tx);

        const beforeThreeDays = await runSavedListingReminderSweep(at("2090-12-07T01:59:00Z"), tx);
        expect(beforeThreeDays).toEqual({ due: 0, claimed: 0, enqueueFailed: 0 });

        const atThreeDays = await runSavedListingReminderSweep(at("2090-12-07T02:00:00Z"), tx);
        expect(atThreeDays).toEqual({ due: 1, claimed: 1, enqueueFailed: 0 });

        const beforeOneDay = await runSavedListingReminderSweep(at("2090-12-09T01:59:00Z"), tx);
        expect(beforeOneDay).toEqual({ due: 0, claimed: 0, enqueueFailed: 0 });

        const atOneDay = await runSavedListingReminderSweep(at("2090-12-09T02:00:00Z"), tx);
        expect(atOneDay).toEqual({ due: 1, claimed: 1, enqueueFailed: 0 });

        expect(enqueuedPayloads()).toEqual([
          {
            userId: saverId,
            competitionId,
            deadlineKind: "registration_close",
            reminderKind: "three_days",
            closeAt: endOfDayWibOf("2090-12-10"),
          },
          {
            userId: saverId,
            competitionId,
            deadlineKind: "registration_close",
            reminderKind: "one_day",
            closeAt: endOfDayWibOf("2090-12-10"),
          },
        ]);
      });
    });
  });

  describe("a repost close with a stated time", () => {
    it("sends both reminders 72 and 24 hours before 15:00 WIB", async () => {
      await inRollback(async (tx) => {
        const staffId = await seedStaff(tx);
        const saverId = await seedSaver(tx);
        const competitionId = await publishRepost(tx, staffId, "Lomba Poster Jam", [
          cabang("Cabang Poster", { date: "2090-12-10", time: "15:00" }),
        ]);
        await saveCompetition(saverId, competitionId, tx);

        const beforeThreeDays = await runSavedListingReminderSweep(at("2090-12-07T07:59:00Z"), tx);
        expect(beforeThreeDays.due).toBe(0);

        const atThreeDays = await runSavedListingReminderSweep(at("2090-12-07T08:00:00Z"), tx);
        expect(atThreeDays.claimed).toBe(1);

        const beforeOneDay = await runSavedListingReminderSweep(at("2090-12-09T07:59:00Z"), tx);
        expect(beforeOneDay.due).toBe(0);

        const atOneDay = await runSavedListingReminderSweep(at("2090-12-09T08:00:00Z"), tx);
        expect(atOneDay.claimed).toBe(1);

        expect(enqueuedPayloads().map((payload) => payload.reminderKind)).toEqual([
          "three_days",
          "one_day",
        ]);
        expect(enqueuedPayloads().map((payload) => payload.closeAt)).toEqual([
          "2090-12-10T08:00:00.000Z",
          "2090-12-10T08:00:00.000Z",
        ]);
      });
    });
  });

  describe("a Lomba with several cabang", () => {
    it("sends one reminder per distinct close, and the shared one names both cabang", async () => {
      await inRollback(async (tx) => {
        const staffId = await seedStaff(tx);
        const saverId = await seedSaver(tx);
        const competitionId = await publishRepost(tx, staffId, "Lomba Tiga Cabang", [
          cabang("Cabang Poster", { date: "2090-12-10", time: null }),
          cabang("Cabang Video", { date: "2090-12-10", time: null }),
          cabang("Cabang Esai", { date: "2090-12-14", time: null }),
        ]);
        await saveCompetition(saverId, competitionId, tx);

        const firstClose = await runSavedListingReminderSweep(at("2090-12-07T02:00:00Z"), tx);
        expect(firstClose).toEqual({ due: 1, claimed: 1, enqueueFailed: 0 });

        const sharedPayload = enqueuedPayloads()[0];
        if (!sharedPayload) throw new Error("No reminder was enqueued");
        await processSavedListingReminderJob({
          id: "job_shared",
          data: sharedPayload,
        } as unknown as SavedListingReminderJob);

        const [sharedNotice] = emailSpy.mock.calls.map(([notice]) => notice);
        expect(sharedNotice?.body).toBe(
          [
            "Ditutup 10 Desember 2090.",
            "Cabang: Cabang Poster, Cabang Video.",
            "Daftar lewat tautan penyelenggara.",
          ].join("\n"),
        );

        const secondClose = await runSavedListingReminderSweep(at("2090-12-11T02:00:00Z"), tx);
        expect(secondClose).toEqual({ due: 1, claimed: 1, enqueueFailed: 0 });

        const closeTimes = (await savedReminderRowsOf(tx, competitionId)).map((row) =>
          row.closeAt.toISOString(),
        );
        expect(closeTimes.sort()).toEqual([
          endOfDayWibOf("2090-12-10"),
          endOfDayWibOf("2090-12-14"),
        ]);
      });
    });
  });

  describe("a submission deadline", () => {
    it("gets its own reminders, also after the registration close has passed", async () => {
      await inRollback(async (tx) => {
        const staffId = await seedStaff(tx);
        const saverId = await seedSaver(tx);
        const competitionId = await publishRepost(tx, staffId, "Lomba Karya Kirim", [
          cabang(
            "Cabang Karya",
            { date: "2090-12-10", time: null },
            { date: "2090-12-20", time: null },
          ),
        ]);
        await saveCompetition(saverId, competitionId, tx);

        const afterRegistrationClose = await runSavedListingReminderSweep(
          at("2090-12-17T02:00:00Z"),
          tx,
        );
        expect(afterRegistrationClose).toEqual({ due: 1, claimed: 1, enqueueFailed: 0 });
        expect(enqueuedPayloads()).toEqual([
          {
            userId: saverId,
            competitionId,
            deadlineKind: "submission_deadline",
            reminderKind: "three_days",
            closeAt: endOfDayWibOf("2090-12-20"),
          },
        ]);

        const [row] = await savedReminderRowsOf(tx, competitionId);
        expect(row?.deadlineKind).toBe("submission_deadline");
      });
    });
  });

  describe("a hosted competition", () => {
    it("reminds a saver with no place at its clock time and nobody who holds one", async () => {
      await inRollback(async (tx) => {
        const competitionId = await seedHostedCompetition(tx, at("2090-12-10T08:00:00Z"));
        const unregisteredId = await seedSaver(tx);
        const confirmedId = await seedSaver(tx);
        const pendingPaymentId = await seedSaver(tx);
        const captainId = await seedSaver(tx);
        const lateMemberId = await seedSaver(tx);
        const cancelledId = await seedSaver(tx);

        await seedOwnRegistration(tx, competitionId, confirmedId, "confirmed");
        await seedOwnRegistration(tx, competitionId, pendingPaymentId, "pending_payment");
        await seedOwnRegistration(tx, competitionId, cancelledId, "cancelled");
        await seedRegisteredTeamWithLateMember(tx, competitionId, captainId, lateMemberId);

        for (const saverId of [
          unregisteredId,
          confirmedId,
          pendingPaymentId,
          captainId,
          lateMemberId,
          cancelledId,
        ]) {
          await saveCompetition(saverId, competitionId, tx);
        }

        const beforeThreeDays = await runSavedListingReminderSweep(at("2090-12-07T07:59:00Z"), tx);
        expect(beforeThreeDays.due).toBe(0);

        const atThreeDays = await runSavedListingReminderSweep(at("2090-12-07T08:00:00Z"), tx);
        expect(atThreeDays).toEqual({ due: 2, claimed: 2, enqueueFailed: 0 });

        const remindedUserIds = enqueuedPayloads().map((payload) => payload.userId);
        expect(remindedUserIds.sort()).toEqual([unregisteredId, cancelledId].sort());
      });
    });
  });

  describe("sending once", () => {
    it("claims nothing on a second sweep at the same time, and reminds again after the close moved", async () => {
      await inRollback(async (tx) => {
        const staffId = await seedStaff(tx);
        const saverId = await seedSaver(tx);
        const competitionId = await publishRepost(tx, staffId, "Lomba Geser Tutup", [
          cabang("Cabang Poster", { date: "2090-12-10", time: null }),
        ]);
        await saveCompetition(saverId, competitionId, tx);

        const first = await runSavedListingReminderSweep(at("2090-12-07T02:00:00Z"), tx);
        expect(first.claimed).toBe(1);

        const second = await runSavedListingReminderSweep(at("2090-12-07T02:00:00Z"), tx);
        expect(second).toEqual({ due: 1, claimed: 0, enqueueFailed: 0 });
        expect(enqueueSpy).toHaveBeenCalledTimes(1);

        await updateRepost(
          staffId,
          competitionId,
          { categories: [cabang("Cabang Poster", { date: "2090-12-11", time: null })] },
          tx,
        );

        const afterMove = await runSavedListingReminderSweep(at("2090-12-08T02:00:00Z"), tx);
        expect(afterMove).toEqual({ due: 1, claimed: 1, enqueueFailed: 0 });
        expect(enqueueSpy).toHaveBeenCalledTimes(2);
        expect(enqueuedPayloads()[1]?.closeAt).toBe(endOfDayWibOf("2090-12-11"));
      });
    });
  });

  describe("a listing that is not live", () => {
    const DUE_AT = at("2090-12-07T02:00:00Z");

    const publishSavedPair = async (tx: Database) => {
      const staffId = await seedStaff(tx);
      const saverId = await seedSaver(tx);
      const affectedId = await publishRepost(tx, staffId, "Lomba Terdampak", [
        cabang("Cabang Poster", { date: "2090-12-10", time: null }),
      ]);
      const controlId = await publishRepost(tx, staffId, "Lomba Kontrol", [
        cabang("Cabang Poster", { date: "2090-12-10", time: null }),
      ]);
      await saveCompetition(saverId, affectedId, tx);
      await saveCompetition(saverId, controlId, tx);
      return { staffId, saverId, affectedId, controlId };
    };

    const expectOnlyControlReminded = async (tx: Database, controlId: string) => {
      const result = await runSavedListingReminderSweep(DUE_AT, tx);
      expect(result).toEqual({ due: 1, claimed: 1, enqueueFailed: 0 });
      expect(enqueuedPayloads().map((payload) => payload.competitionId)).toEqual([controlId]);
    };

    it("sends nothing for a taken-down repost", async () => {
      await inRollback(async (tx) => {
        const { staffId, affectedId, controlId } = await publishSavedPair(tx);
        await takedownRepostAsStaff(staffId, affectedId, "Duplikat listing", tx);
        await expectOnlyControlReminded(tx, controlId);
      });
    });

    // Planted directly: a published repost is taken down and never deleted by any service, so the
    // deleted_at stamp is the only way to reach the condition.
    it("sends nothing for a deleted repost", async () => {
      await inRollback(async (tx) => {
        const { affectedId, controlId } = await publishSavedPair(tx);
        await tx
          .update(schema.competitions)
          .set({ deletedAt: new Date() })
          .where(eq(schema.competitions.id, affectedId));
        await expectOnlyControlReminded(tx, controlId);
      });
    });

    // A repost can be neither frozen nor cancelled (a check of the database), so these two cases use
    // hosted competitions. Planted directly: the freeze and cancel services need a staff session and
    // evidence this test does not build, and the reminder reads only the two stamps.
    const publishSavedHostedPair = async (tx: Database) => {
      const saverId = await seedSaver(tx);
      const affectedId = await seedHostedCompetition(tx, at("2090-12-10T08:00:00Z"));
      const controlId = await seedHostedCompetition(tx, at("2090-12-10T08:00:00Z"));
      await saveCompetition(saverId, affectedId, tx);
      await saveCompetition(saverId, controlId, tx);
      return { affectedId, controlId };
    };

    it("sends nothing for a frozen hosted competition", async () => {
      await inRollback(async (tx) => {
        const { affectedId, controlId } = await publishSavedHostedPair(tx);
        await tx
          .update(schema.competitions)
          .set({ frozenAt: new Date(), frozenReason: "Dibekukan untuk pemeriksaan" })
          .where(eq(schema.competitions.id, affectedId));
        const result = await runSavedListingReminderSweep(at("2090-12-07T08:00:00Z"), tx);
        expect(result).toEqual({ due: 1, claimed: 1, enqueueFailed: 0 });
        expect(enqueuedPayloads().map((payload) => payload.competitionId)).toEqual([controlId]);
      });
    });

    it("sends nothing for a cancelled hosted competition", async () => {
      await inRollback(async (tx) => {
        const { affectedId, controlId } = await publishSavedHostedPair(tx);
        await tx
          .update(schema.competitions)
          .set({ cancelledAt: new Date(), cancellationReason: "fraud" })
          .where(eq(schema.competitions.id, affectedId));
        await copyCompetitionSettingsToCabang(tx, affectedId);
        const result = await runSavedListingReminderSweep(at("2090-12-07T08:00:00Z"), tx);
        expect(result).toEqual({ due: 1, claimed: 1, enqueueFailed: 0 });
        expect(enqueuedPayloads().map((payload) => payload.competitionId)).toEqual([controlId]);
      });
    });

    // Planted directly: a suspension is a staff action with no service that this test reaches. The
    // same sweep sends again once the suspension is lifted, which shows the suspension was the only
    // thing holding the reminder back.
    it("sends nothing for a repost in a suspended workspace", async () => {
      await inRollback(async (tx) => {
        const { affectedId } = await publishSavedPair(tx);
        const [affected] = await tx
          .select({ institutionId: schema.competitions.institutionId })
          .from(schema.competitions)
          .where(eq(schema.competitions.id, affectedId));
        const institutionId = affected?.institutionId ?? "";

        await tx
          .update(schema.institutions)
          .set({ suspendedAt: new Date() })
          .where(eq(schema.institutions.id, institutionId));
        const suspended = await runSavedListingReminderSweep(DUE_AT, tx);
        expect(suspended).toEqual({ due: 0, claimed: 0, enqueueFailed: 0 });

        await tx
          .update(schema.institutions)
          .set({ suspendedAt: null })
          .where(eq(schema.institutions.id, institutionId));
        const lifted = await runSavedListingReminderSweep(DUE_AT, tx);
        expect(lifted).toEqual({ due: 2, claimed: 2, enqueueFailed: 0 });
      });
    });
  });

  describe("a late sweep", () => {
    it("does not send a reminder whose time passed 24 hours ago, and sends one a millisecond younger", async () => {
      await inRollback(async (tx) => {
        const staffId = await seedStaff(tx);
        const saverId = await seedSaver(tx);
        const competitionId = await publishRepost(tx, staffId, "Lomba Sweep Telat", [
          cabang("Cabang Poster", { date: "2090-12-10", time: null }),
        ]);
        await saveCompetition(saverId, competitionId, tx);

        const exactlyOneDayLate = await runSavedListingReminderSweep(
          at("2090-12-08T02:00:00.000Z"),
          tx,
        );
        expect(exactlyOneDayLate).toEqual({ due: 0, claimed: 0, enqueueFailed: 0 });

        const justInTime = await runSavedListingReminderSweep(at("2090-12-08T01:59:59.999Z"), tx);
        expect(justInTime).toEqual({ due: 1, claimed: 1, enqueueFailed: 0 });
      });
    });
  });

  describe("a failed enqueue", () => {
    it("leaves the claimed row, logs, and is not retried", async () => {
      await inRollback(async (tx) => {
        const staffId = await seedStaff(tx);
        const saverId = await seedSaver(tx);
        const competitionId = await publishRepost(tx, staffId, "Lomba Antrean Gagal", [
          cabang("Cabang Poster", { date: "2090-12-10", time: null }),
        ]);
        await saveCompetition(saverId, competitionId, tx);

        const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
        enqueueSpy.mockRejectedValueOnce(new Error("redis unavailable"));

        const failed = await runSavedListingReminderSweep(at("2090-12-07T02:00:00Z"), tx);
        expect(failed).toEqual({ due: 1, claimed: 1, enqueueFailed: 1 });
        expect(warnSpy).toHaveBeenCalledWith(
          "saved.listing.reminder.enqueue_failed",
          expect.objectContaining({ competitionId, userId: saverId, error: "redis unavailable" }),
        );

        const rows = await savedReminderRowsOf(tx, competitionId);
        expect(rows).toHaveLength(1);

        const rerun = await runSavedListingReminderSweep(at("2090-12-07T02:00:00Z"), tx);
        expect(rerun).toEqual({ due: 1, claimed: 0, enqueueFailed: 0 });
        expect(enqueueSpy).toHaveBeenCalledTimes(1);
        warnSpy.mockRestore();
      });
    });
  });

  describe("the notice job through the real claim", () => {
    it("writes the inbox row and sends the email for the enqueued reminder", async () => {
      await inRollback(async (tx) => {
        const staffId = await seedStaff(tx);
        const saverId = await seedSaver(tx);
        const competitionId = await publishRepost(tx, staffId, "Lomba Notice Nyata", [
          cabang("Cabang Poster", { date: "2090-12-10", time: "15:00" }),
        ]);
        await saveCompetition(saverId, competitionId, tx);

        await runSavedListingReminderSweep(at("2090-12-09T08:00:00Z"), tx);
        const payload = enqueuedPayloads()[0];
        if (!payload) throw new Error("No reminder was enqueued");
        await processSavedListingReminderJob({
          id: "job_real",
          data: payload,
        } as unknown as SavedListingReminderJob);

        const inboxRows = await tx
          .select()
          .from(schema.notifications)
          .where(
            and(
              eq(schema.notifications.userId, saverId),
              eq(schema.notifications.type, "saved_listing_reminder"),
            ),
          );
        expect(inboxRows).toHaveLength(1);
        expect(inboxRows[0]?.title).toBe("Pendaftaran Lomba Notice Nyata ditutup besok");
        expect(emailSpy).toHaveBeenCalledTimes(1);
        expect(emailSpy.mock.calls[0]?.[0].title).toBe(
          "Pendaftaran Lomba Notice Nyata ditutup besok",
        );
      });
    });
  });
});
