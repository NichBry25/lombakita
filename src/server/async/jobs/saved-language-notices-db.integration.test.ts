// @vitest-environment node
//
// THE LANGUAGE OF A NOTICE FOLLOWS THE ACCOUNT, measured on a real Postgres. The processors are
// called directly with the email senders mocked, the language is written to users.language, and the
// inbox rows are read from the notifications table. Every case runs inside a transaction that is
// always rolled back, and the transaction stands in for the database the jobs read.

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { AppLanguage } from "@/lib/language/app-languages";
import * as schema from "@/server/db/schema";
import {
  competitionRegistrations,
  competitionResults,
  competitions,
  financeFeeRules,
  institutionMemberships,
  notifications,
  users,
} from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { INSTITUTION_CANCELLATION_REASON } from "@/server/competitions/competition-lifecycle";
import {
  NOTIFICATION_TYPES,
  type NotificationType,
} from "@/server/notifications/notification-types";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";
import {
  seedPerson,
  seedTeam,
  seedTeamCompetition,
  type SeededPerson,
  type SeededTeamCompetition,
} from "@/server/testing/team-seed";
import {
  processCompetitionCancelledJob,
  type CompetitionCancelledJob,
} from "./competition-cancelled";
import { processCompetitionEditedJob, type CompetitionEditedJob } from "./competition-edited";
import {
  processFeeRuleChangeNoticeJob,
  type FeeRuleChangeNoticeJob,
} from "./fee-rule-change-notice";
import { processOrganizerActivityJob, type OrganizerActivityJob } from "./organizer-activity";
import { processPaymentOutcomeJob, type PaymentOutcomeJob } from "./payment-outcome";
import { processRegistrantReminderJob, type RegistrantReminderJob } from "./registrant-reminder";
import { processResultPublishedJob, type ResultPublishedJob } from "./result-published";

const deliveryState = vi.hoisted(() => ({ database: null as unknown }));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return {
    ...actual,
    getDb: () => (deliveryState.database ?? actual.getDb()) as ReturnType<typeof actual.getDb>,
  };
});

const emailSpies = vi.hoisted(() => ({
  sendResultPublishedEmail: vi.fn(),
  sendCompetitionCancelledEmail: vi.fn(),
  sendPaymentOutcomeEmail: vi.fn(),
  sendFeeRuleChangeEmail: vi.fn(),
  sendCompetitionEditedEmail: vi.fn(),
  sendRegistrantReminderEmail: vi.fn(),
}));

vi.mock("@/server/notifications/notification-email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/notifications/notification-email")>()),
  ...emailSpies,
}));

beforeEach(() => {
  for (const spy of Object.values(emailSpies)) {
    spy.mockReset();
    spy.mockResolvedValue(undefined);
  }
});

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end();
});

const inRollback = async (body: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("no database");
  try {
    await db.transaction(async (tx) => {
      deliveryState.database = tx;
      try {
        await body(tx as unknown as Database);
      } finally {
        deliveryState.database = null;
      }
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

const MARKER = "savedlang";
const TITLE = "Lomba Uji";
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

const jobOf = <Job>(data: Record<string, unknown>): Job => {
  const job = { id: "job-saved-language", data, updateData: async () => undefined };
  return job as unknown as Job;
};

const saveLanguage = async (tx: Database, userId: string, language: AppLanguage): Promise<void> => {
  await tx.update(users).set({ language }).where(eq(users.id, userId));
};

type Entrants = {
  competition: SeededTeamCompetition;
  teamId: string;
  andi: SeededPerson;
  budi: SeededPerson;
  andiRegistrationId: string;
  budiRegistrationId: string;
};

// A team of two with a confirmed registration each. Andi reads English and Budi reads Indonesian.
const seedTwoEntrants = async (tx: Database): Promise<Entrants> => {
  const competition = await seedTeamCompetition(tx, MARKER, { minTeamSize: 2, maxTeamSize: 3 });
  await tx
    .update(competitions)
    .set({ title: TITLE })
    .where(eq(competitions.id, competition.competitionId));
  const andi = await seedPerson(tx, MARKER);
  const budi = await seedPerson(tx, MARKER);
  await saveLanguage(tx, andi.id, "en");
  await saveLanguage(tx, budi.id, "id");
  const teamId = await seedTeam(tx, competition, andi, [budi]);

  const registrationOf = async (person: SeededPerson): Promise<string> => {
    const [row] = await tx
      .insert(competitionRegistrations)
      .values({
        studentId: person.id,
        competitionId: competition.competitionId,
        categoryId: competition.categoryId,
        teamId,
        registrationType: "team",
        status: "confirmed",
      })
      .returning({ id: competitionRegistrations.id });
    return row!.id;
  };
  const andiRegistrationId = await registrationOf(andi);
  const budiRegistrationId = await registrationOf(budi);

  return { competition, teamId, andi, budi, andiRegistrationId, budiRegistrationId };
};

const noticesOf = (tx: Database, userId: string, type: NotificationType) =>
  tx
    .select({ title: notifications.title, body: notifications.body })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.type, type)));

const emailArgumentsOf = (spy: ReturnType<typeof vi.fn>, recipientId: string): unknown[] =>
  spy.mock.calls
    .map(([email]) => email as { recipientId: string })
    .filter((email) => email.recipientId === recipientId);

describe.skipIf(skipWithoutDatabase)("one job with two recipients of two languages", () => {
  it("words the published result of a team for each of them", async () => {
    await inRollback(async (tx) => {
      const { competition, teamId, andi, budi, andiRegistrationId } = await seedTwoEntrants(tx);
      const publishedAt = new Date();
      await tx.insert(competitionResults).values({
        registrationId: andiRegistrationId,
        competitionId: competition.competitionId,
        resultStatus: "published",
        publishedAt,
        firstPublishedAt: publishedAt,
      });

      await processResultPublishedJob(
        jobOf<ResultPublishedJob>({
          registrationId: andiRegistrationId,
          competitionId: competition.competitionId,
          teamId,
        }),
      );

      expect(await noticesOf(tx, andi.id, NOTIFICATION_TYPES.resultPublished)).toEqual([
        {
          title: "Results announced",
          body: 'The results of the competition "Lomba Uji" have been announced.',
        },
      ]);
      expect(await noticesOf(tx, budi.id, NOTIFICATION_TYPES.resultPublished)).toEqual([
        { title: "Hasil diumumkan", body: 'Hasil lomba "Lomba Uji" telah diumumkan.' },
      ]);
      const spy = emailSpies.sendResultPublishedEmail;
      expect(emailArgumentsOf(spy, andi.id)).toEqual([
        expect.objectContaining({ toEmail: andi.email, language: "en" }),
      ]);
      expect(emailArgumentsOf(spy, budi.id)).toEqual([
        expect.objectContaining({ toEmail: budi.email, language: "id" }),
      ]);
    });
  });

  it("words a canceled competition for each of them", async () => {
    await inRollback(async (tx) => {
      const { competition, andi, budi, andiRegistrationId, budiRegistrationId } =
        await seedTwoEntrants(tx);
      const cancelledAt = new Date();
      await tx
        .update(competitionRegistrations)
        .set({
          status: "cancelled",
          cancellationReason: INSTITUTION_CANCELLATION_REASON,
          cancelledAt,
        })
        .where(inArray(competitionRegistrations.id, [andiRegistrationId, budiRegistrationId]));

      await processCompetitionCancelledJob(
        jobOf<CompetitionCancelledJob>({
          competitionId: competition.competitionId,
          epoch: cancelledAt.getTime(),
        }),
      );

      expect(await noticesOf(tx, andi.id, NOTIFICATION_TYPES.competitionCancelled)).toEqual([
        {
          title: "Competition canceled",
          body: '"Lomba Uji", which you registered for, was canceled by the organizer.',
        },
      ]);
      expect(await noticesOf(tx, budi.id, NOTIFICATION_TYPES.competitionCancelled)).toEqual([
        {
          title: "Lomba dibatalkan",
          body: '"Lomba Uji" yang Anda daftarkan telah dibatalkan oleh penyelenggara.',
        },
      ]);
      const spy = emailSpies.sendCompetitionCancelledEmail;
      expect(emailArgumentsOf(spy, andi.id)).toEqual([
        expect.objectContaining({ toEmail: andi.email, language: "en" }),
      ]);
      expect(emailArgumentsOf(spy, budi.id)).toEqual([
        expect.objectContaining({ toEmail: budi.email, language: "id" }),
      ]);
    });
  });

  it("words the outcome of a team's payment for each of them", async () => {
    await inRollback(async (tx) => {
      const { andi, budi, andiRegistrationId } = await seedTwoEntrants(tx);

      await processPaymentOutcomeJob(
        jobOf<PaymentOutcomeJob>({
          paymentId: "payment-saved-language",
          registrationId: andiRegistrationId,
          competitionTitle: TITLE,
          outcome: "verified",
          owedAmount: 150_000,
          currency: "IDR",
          rejectionReason: null,
          resubmissionAllowed: null,
          recipientUserIds: [andi.id, budi.id],
        }),
      );

      expect(await noticesOf(tx, andi.id, NOTIFICATION_TYPES.paymentOutcome)).toEqual([
        {
          title: "Payment verified for Lomba Uji",
          body: "The organizer has verified the payment of Rp\u00a0150,000. Your registration is active.",
        },
      ]);
      expect(await noticesOf(tx, budi.id, NOTIFICATION_TYPES.paymentOutcome)).toEqual([
        {
          title: "Pembayaran diverifikasi untuk Lomba Uji",
          body: "Penyelenggara telah memverifikasi pembayaran sebesar Rp\u00a0150.000. Pendaftaran Anda aktif.",
        },
      ]);
      const spy = emailSpies.sendPaymentOutcomeEmail;
      expect(emailArgumentsOf(spy, andi.id)).toEqual([
        expect.objectContaining({ amount: "Rp\u00a0150,000", language: "en" }),
      ]);
      expect(emailArgumentsOf(spy, budi.id)).toEqual([
        expect.objectContaining({ amount: "Rp\u00a0150.000", language: "id" }),
      ]);
    });
  });

  it("words a change of the service fee for each of them", async () => {
    await inRollback(async (tx) => {
      const { competition, andi, budi } = await seedTwoEntrants(tx);
      await tx.insert(institutionMemberships).values(
        [andi, budi].map((person) => ({
          institutionId: competition.institutionId,
          userId: person.id,
          membershipRole: "institution_staff" as const,
          status: "active" as const,
        })),
      );
      const effectiveFrom = new Date("2027-03-21T03:00:00.000Z");
      const [paidLomba] = await tx
        .insert(competitions)
        .values({
          institutionId: competition.institutionId,
          slug: `${competition.competitionSlug}-paid`,
          title: "Lomba Puisi",
          status: "published",
          mode: "individual",
          registrationEndAt: new Date(effectiveFrom.getTime() + 40 * DAY_MS),
          feeAmount: 150_000,
          feeCurrency: "IDR",
          paymentWindowDays: 3,
        })
        .returning({ id: competitions.id });
      await plantCabangFromCompetition(tx, paidLomba!.id);
      const [rule] = await tx
        .insert(financeFeeRules)
        .values({
          institutionId: competition.institutionId,
          currency: "IDR",
          basisPoints: 250,
          flatAmount: 0,
          effectiveFrom,
          asksConsent: true,
        })
        .returning({ id: financeFeeRules.id });

      await processFeeRuleChangeNoticeJob(
        jobOf<FeeRuleChangeNoticeJob>({
          feeRuleId: rule!.id,
          institutionId: competition.institutionId,
          kind: "scheduled",
        }),
      );

      const english = "The Lombakita service fee changes on 21 March 2027 at 10:00 WIB";
      const indonesian = "Biaya layanan Lombakita berubah mulai 21 Maret 2027 pukul 10.00 WIB";
      const andiNotices = await noticesOf(tx, andi.id, NOTIFICATION_TYPES.feeRuleChangeNotice);
      const budiNotices = await noticesOf(tx, budi.id, NOTIFICATION_TYPES.feeRuleChangeNotice);
      expect(andiNotices.map((notice) => notice.title)).toEqual([english]);
      expect(budiNotices.map((notice) => notice.title)).toEqual([indonesian]);
      const spy = emailSpies.sendFeeRuleChangeEmail;
      expect(emailArgumentsOf(spy, andi.id)).toEqual([
        expect.objectContaining({
          title: english,
          body: andiNotices[0]!.body,
          linkLine: expect.stringContaining(
            "Open the competition Lomba Puisi to approve the new fee: ",
          ),
        }),
      ]);
      expect(emailArgumentsOf(spy, budi.id)).toEqual([
        expect.objectContaining({
          title: indonesian,
          body: budiNotices[0]!.body,
          linkLine: expect.stringContaining("Buka lomba Lomba Puisi untuk menyetujui: "),
        }),
      ]);
    });
  });
});

describe.skipIf(skipWithoutDatabase)("a job that runs again after a change of language", () => {
  it("writes one notice of an edited competition", async () => {
    await inRollback(async (tx) => {
      const { competition, andi } = await seedTwoEntrants(tx);
      const job = jobOf<CompetitionEditedJob>({
        competitionId: competition.competitionId,
        categoryId: competition.categoryId,
        changedFields: ["feeAmount"],
        epoch: Date.now() - HOUR_MS,
      });

      await processCompetitionEditedJob(job);
      await saveLanguage(tx, andi.id, "id");
      await processCompetitionEditedJob(job);

      const notices = await noticesOf(tx, andi.id, NOTIFICATION_TYPES.competitionEdited);
      expect(notices.map((notice) => notice.title)).toEqual(["Competition updated"]);
    });
  });

  it("writes one reminder of a registration", async () => {
    await inRollback(async (tx) => {
      const { competition, andi } = await seedTwoEntrants(tx);
      const job = jobOf<RegistrantReminderJob>({
        userId: andi.id,
        categoryId: competition.categoryId,
        reminderKind: "event_start_one_day",
        dueFor: new Date(Date.now() + DAY_MS).toISOString(),
        epoch: Date.now() - HOUR_MS,
      });

      await processRegistrantReminderJob(job);
      await saveLanguage(tx, andi.id, "id");
      await processRegistrantReminderJob(job);

      const notices = await noticesOf(tx, andi.id, NOTIFICATION_TYPES.registrantReminder);
      expect(notices.map((notice) => notice.title)).toEqual(["Competition starts tomorrow"]);
      expect(emailSpies.sendRegistrantReminderEmail.mock.calls.map(([email]) => email)).toEqual([
        expect.objectContaining({ language: "en" }),
        expect.objectContaining({ language: "id" }),
      ]);
    });
  });

  it("writes one notice of the activity on a competition", async () => {
    await inRollback(async (tx) => {
      const { competition } = await seedTwoEntrants(tx);
      await saveLanguage(tx, competition.organiserId, "en");
      const job = jobOf<OrganizerActivityJob>({
        categoryId: competition.categoryId,
        activityKind: "registration",
        count: 2,
        epoch: Date.now() - HOUR_MS,
      });

      await processOrganizerActivityJob(job);
      await saveLanguage(tx, competition.organiserId, "id");
      await processOrganizerActivityJob(job);

      const notices = await noticesOf(
        tx,
        competition.organiserId,
        NOTIFICATION_TYPES.organizerActivity,
      );
      expect(notices.map((notice) => notice.title)).toEqual([
        "Lomba Uji: 2 new registered participants",
      ]);
    });
  });
});
