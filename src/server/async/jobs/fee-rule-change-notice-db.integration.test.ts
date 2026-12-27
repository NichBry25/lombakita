// @vitest-environment node
//
// WHO IS TOLD OF A FEE RULE CHANGE, measured on a real Postgres. The rules are saved and cancelled
// through the real services, the processors are called directly with the enqueue module and the email
// sender mocked, and nothing resolves a recipient or a rule on the side. Every case runs inside a
// transaction that is always rolled back, and the transaction stands in for the database the jobs read.

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/server/db/schema";
import {
  competitions,
  financeFeeRuleConsents,
  financeFeeRuleNotices,
  financeFeeRules,
  institutionMemberships,
  institutions,
  notifications,
  users,
} from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import type { FeeRuleChangeNoticePayload } from "@/server/async/contracts";
import { stampEnqueueEnvironment } from "@/server/async/enqueue-environment";
import { cancelFeeRule } from "@/server/finance/fee-rule-cancel";
import { createFeeRule, type CreateFeeRuleInput } from "@/server/finance/fee-rule-service";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";
import {
  processFeeRuleChangeFanoutJob,
  type FeeRuleChangeFanoutJob,
} from "@/server/async/jobs/fee-rule-change-fanout";
import {
  processFeeRuleChangeNoticeJob,
  type FeeRuleChangeNoticeJob,
} from "@/server/async/jobs/fee-rule-change-notice";

const enqueueSpies = vi.hoisted(() => ({ enqueueFeeRuleChangeNotice: vi.fn() }));

vi.mock("@/server/async/enqueue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/async/enqueue")>()),
  ...enqueueSpies,
}));

const deliveryState = vi.hoisted(() => ({ database: null as unknown }));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return {
    ...actual,
    getDb: () => (deliveryState.database ?? actual.getDb()) as ReturnType<typeof actual.getDb>,
  };
});

const emailSpies = vi.hoisted(() => ({ sendFeeRuleChangeEmail: vi.fn() }));

vi.mock("@/server/notifications/notification-email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/notifications/notification-email")>()),
  ...emailSpies,
}));

beforeEach(() => {
  enqueueSpies.enqueueFeeRuleChangeNotice.mockReset();
  enqueueSpies.enqueueFeeRuleChangeNotice.mockResolvedValue({});
  emailSpies.sendFeeRuleChangeEmail.mockReset();
  emailSpies.sendFeeRuleChangeEmail.mockResolvedValue(undefined);
});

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
      deliveryState.database = tx;
      try {
        await body(tx);
      } finally {
        deliveryState.database = null;
      }
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

let seq = 0;
const uniqueSuffix = (): string => `${Date.now()}-${seq++}`;

const DAY_MS = 24 * 60 * 60 * 1000;
const T = new Date("2027-03-01T03:00:00.000Z");
const dayOf = (n: number): Date => new Date(T.getTime() + n * DAY_MS);

const NOTICE_TYPE = "fee_rule_change_notice";

const asDatabase = (tx: Tx): Database => tx as unknown as Database;

const silenceExistingInstitutions = async (tx: Tx): Promise<void> => {
  await tx.execute(sql`
    INSERT INTO finance_fee_rules (institution_id, currency, basis_points, flat_amount, effective_from, asks_consent)
    SELECT id, 'IDR', 0, 0, ${dayOf(-30).toISOString()}::timestamptz, false FROM institutions
  `);
};

const seedUser = async (
  tx: Tx,
  label: string,
  role: "candidate" | "finance_ops" = "candidate",
): Promise<{ id: string; email: string }> => {
  const id = uniqueSuffix();
  const [user] = await tx
    .insert(users)
    .values({
      email: `fee_notice_${label}_${id}@example.test`,
      username: `fee_notice_${label}_${id}`,
      role,
      candidateVerifiedAt: T,
    })
    .returning({ id: users.id, email: users.email });
  return user!;
};

const seedInstitution = async (tx: Tx): Promise<{ id: string; slug: string; name: string }> => {
  const id = uniqueSuffix();
  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `fee-notice-inst-${id}`,
      displayName: `Penyelenggara ${id}`,
      institutionType: "personal",
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id, slug: institutions.slug, name: institutions.displayName });
  return institution!;
};

const giveMembership = async (
  tx: Tx,
  institutionId: string,
  userId: string,
  membershipRole: "institution_owner" | "institution_staff" | "institution_member",
  status: "active" | "inactive" = "active",
): Promise<void> => {
  await tx.insert(institutionMemberships).values({ institutionId, userId, membershipRole, status });
};

const seedPaidLomba = async (
  tx: Tx,
  institutionId: string,
  title: string,
): Promise<{ id: string; slug: string }> => {
  const id = uniqueSuffix();
  const [competition] = await tx
    .insert(competitions)
    .values({
      institutionId,
      slug: `fee-notice-lomba-${id}`,
      title,
      status: "published",
      mode: "individual",
      registrationEndAt: dayOf(60),
      feeAmount: 150_000,
      feeCurrency: "IDR",
      paymentWindowDays: 3,
    })
    .returning({ id: competitions.id, slug: competitions.slug });
  await plantCabangFromCompetition(tx, competition!.id);
  return competition!;
};

type Fixture = {
  operatorId: string;
  institution: { id: string; slug: string; name: string };
  ownerId: string;
  staffId: string;
  memberId: string;
  inactiveStaffId: string;
  lomba: { id: string; slug: string };
};

const seedAskedInstitution = async (tx: Tx): Promise<Fixture> => {
  const operator = await seedUser(tx, "ops", "finance_ops");
  const institution = await seedInstitution(tx);
  const owner = await seedUser(tx, "owner");
  const staff = await seedUser(tx, "staff");
  const member = await seedUser(tx, "member");
  const inactiveStaff = await seedUser(tx, "inactive");
  await giveMembership(tx, institution.id, owner.id, "institution_owner");
  await giveMembership(tx, institution.id, staff.id, "institution_staff");
  await giveMembership(tx, institution.id, member.id, "institution_member");
  await giveMembership(tx, institution.id, inactiveStaff.id, "institution_staff", "inactive");
  const lomba = await seedPaidLomba(tx, institution.id, "Lomba Puisi");
  return {
    operatorId: operator.id,
    institution,
    ownerId: owner.id,
    staffId: staff.id,
    memberId: member.id,
    inactiveStaffId: inactiveStaff.id,
    lomba,
  };
};

const ruleInput = (
  institutionId: string | null,
  basisPoints: number,
  startsAt: Date,
): CreateFeeRuleInput => ({
  institutionId,
  currency: "IDR",
  basisPoints,
  flatAmount: 0,
  minimumFeeAmount: null,
  maximumFeeAmount: null,
  effectiveFrom: startsAt,
  effectiveTo: null,
});

const seedNonAskingGlobalRule = async (tx: Tx): Promise<void> => {
  await tx.insert(financeFeeRules).values({
    institutionId: null,
    currency: "IDR",
    basisPoints: 0,
    flatAmount: 0,
    effectiveFrom: dayOf(-10),
    asksConsent: false,
  });
};

const saveRule = (
  tx: Tx,
  operatorId: string,
  institutionId: string | null,
  basisPoints: number,
  startsAt: Date,
  savedAt: Date,
) =>
  createFeeRule(
    operatorId,
    ruleInput(institutionId, basisPoints, startsAt),
    asDatabase(tx),
    savedAt,
  );

type RecordingJob = FeeRuleChangeNoticeJob & { data: FeeRuleChangeNoticePayload };

const makeNoticeJob = (data: FeeRuleChangeNoticePayload): RecordingJob => {
  const job = {
    id: "job-fee-notice",
    data,
    updateData: async (next: FeeRuleChangeNoticePayload) => {
      job.data = next;
    },
  };
  return job as unknown as RecordingJob;
};

const noticeRowsOf = async (tx: Tx, userIds: string[]) =>
  tx
    .select()
    .from(notifications)
    .where(and(inArray(notifications.userId, userIds), eq(notifications.type, NOTICE_TYPE)));

const noticeKeysOfRule = async (tx: Tx, feeRuleId: string): Promise<string[]> => {
  const rows = await tx
    .select({
      institutionId: financeFeeRuleNotices.institutionId,
      kind: financeFeeRuleNotices.kind,
    })
    .from(financeFeeRuleNotices)
    .where(eq(financeFeeRuleNotices.feeRuleId, feeRuleId));
  return rows.map((row) => `${row.institutionId}:${row.kind}`).sort();
};

const noticeKeys = (...entries: Array<[institutionId: string, kind: string]>): string[] =>
  entries.map(([institutionId, kind]) => `${institutionId}:${kind}`).sort();

describe.skipIf(skipWithoutDatabase)("the fee rule change notices (real database)", () => {
  it("tells the owner and the staff of an asked institution, once", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedAskedInstitution(tx);
      await seedNonAskingGlobalRule(tx);
      const rule = await saveRule(tx, fixture.operatorId, null, 250, dayOf(20), dayOf(0));
      const everyone = [
        fixture.ownerId,
        fixture.staffId,
        fixture.memberId,
        fixture.inactiveStaffId,
      ];
      const job = makeNoticeJob({
        feeRuleId: rule.id,
        institutionId: fixture.institution.id,
        kind: "scheduled",
      });

      await processFeeRuleChangeNoticeJob(job);

      const rows = await noticeRowsOf(tx, everyone);
      expect(rows.map((row) => row.userId).sort()).toEqual(
        [fixture.ownerId, fixture.staffId].sort(),
      );
      for (const row of rows) {
        expect(row.title).toBe(
          "Biaya layanan Lombakita berubah mulai 21 Maret 2027 pukul 10.00 WIB",
        );
        expect(row.body).toContain(
          "Setujui sebelum 21 Maret 2027 pukul 10.00 WIB agar pendaftaran berbayar tetap dibuka.",
        );
        expect(row.body).toContain("Biaya saat ini 0%.");
        expect(row.body).toContain("Biaya baru 2,5%.");
        expect(row.body).toContain("Lomba yang terdampak: Lomba Puisi.");
      }

      expect(emailSpies.sendFeeRuleChangeEmail).toHaveBeenCalledTimes(2);
      for (const [email] of emailSpies.sendFeeRuleChangeEmail.mock.calls) {
        expect(
          (email as { linkLine: string }).linkLine.endsWith(`/competitions/${fixture.lomba.slug}`),
        ).toBe(true);
      }

      const secondRun = makeNoticeJob(job.data);
      await processFeeRuleChangeNoticeJob(secondRun);

      expect(await noticeRowsOf(tx, everyone)).toHaveLength(2);
    });
  });

  it("keeps the environment stamp of its job options through its own data write", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedAskedInstitution(tx);
      await seedNonAskingGlobalRule(tx);
      const rule = await saveRule(tx, fixture.operatorId, null, 250, dayOf(20), dayOf(0));
      const job = makeNoticeJob({
        feeRuleId: rule.id,
        institutionId: fixture.institution.id,
        kind: "scheduled",
      });
      const stampedOptions = stampEnqueueEnvironment({ jobId: "job-fee-notice" });
      job.opts = stampEnqueueEnvironment({ jobId: "job-fee-notice" });

      await processFeeRuleChangeNoticeJob(job);

      expect(job.data.inboxWritten).toBe(true);
      expect(stampedOptions).toHaveProperty("enqueuedByEnvironment");
      expect(job.opts).toEqual(stampedOptions);
    });
  });

  it("tells an institution once, also through a second job for the same rule", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedAskedInstitution(tx);
      await seedNonAskingGlobalRule(tx);
      const rule = await saveRule(tx, fixture.operatorId, null, 250, dayOf(20), dayOf(0));
      const data: FeeRuleChangeNoticePayload = {
        feeRuleId: rule.id,
        institutionId: fixture.institution.id,
        kind: "scheduled",
      };
      const recipients = [fixture.ownerId, fixture.staffId];

      await processFeeRuleChangeNoticeJob(makeNoticeJob(data));
      expect(await noticeRowsOf(tx, recipients)).toHaveLength(2);
      expect(emailSpies.sendFeeRuleChangeEmail).toHaveBeenCalledTimes(2);

      await processFeeRuleChangeNoticeJob(makeNoticeJob({ ...data }));

      expect(await noticeRowsOf(tx, recipients)).toHaveLength(2);
      expect(emailSpies.sendFeeRuleChangeEmail).toHaveBeenCalledTimes(2);
    });
  });

  it("a retried job that wrote its rows still sends its emails", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedAskedInstitution(tx);
      await seedNonAskingGlobalRule(tx);
      const rule = await saveRule(tx, fixture.operatorId, null, 250, dayOf(20), dayOf(0));
      const recipients = [fixture.ownerId, fixture.staffId];
      const firstJob = makeNoticeJob({
        feeRuleId: rule.id,
        institutionId: fixture.institution.id,
        kind: "scheduled",
      });
      await processFeeRuleChangeNoticeJob(firstJob);

      await processFeeRuleChangeNoticeJob(makeNoticeJob(firstJob.data));

      expect(await noticeRowsOf(tx, recipients)).toHaveLength(2);
      expect(emailSpies.sendFeeRuleChangeEmail).toHaveBeenCalledTimes(4);
    });
  });

  it("tells of a rule saved again for the start of a cancelled one", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedAskedInstitution(tx);
      await seedNonAskingGlobalRule(tx);
      const recipients = [fixture.ownerId, fixture.staffId];
      const cancelledRule = await saveRule(tx, fixture.operatorId, null, 250, dayOf(20), dayOf(0));
      await processFeeRuleChangeNoticeJob(
        makeNoticeJob({
          feeRuleId: cancelledRule.id,
          institutionId: fixture.institution.id,
          kind: "scheduled",
        }),
      );
      expect(await noticeRowsOf(tx, recipients)).toHaveLength(2);
      await cancelFeeRule(fixture.operatorId, cancelledRule.id, asDatabase(tx), dayOf(1));
      const savedAgain = await saveRule(tx, fixture.operatorId, null, 300, dayOf(20), dayOf(1));

      await processFeeRuleChangeNoticeJob(
        makeNoticeJob({
          feeRuleId: savedAgain.id,
          institutionId: fixture.institution.id,
          kind: "scheduled",
        }),
      );

      const rows = await noticeRowsOf(tx, recipients);
      expect(rows).toHaveLength(4);
      const newRows = rows.filter((row) => row.body.includes("Biaya baru 3%."));
      expect(newRows).toHaveLength(2);
      for (const row of newRows) {
        expect(row.title).toBe(
          "Biaya layanan Lombakita berubah mulai 21 Maret 2027 pukul 10.00 WIB",
        );
      }
    });
  });

  it("tells nobody at an institution that has consented, or that the rule no longer asks", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedAskedInstitution(tx);
      await seedNonAskingGlobalRule(tx);
      const rule = await saveRule(tx, fixture.operatorId, null, 250, dayOf(20), dayOf(0));
      const everyone = [fixture.ownerId, fixture.staffId];
      const data: FeeRuleChangeNoticePayload = {
        feeRuleId: rule.id,
        institutionId: fixture.institution.id,
        kind: "scheduled",
      };

      await processFeeRuleChangeNoticeJob(makeNoticeJob(data));
      expect(await noticeRowsOf(tx, everyone)).toHaveLength(2);
      await tx.delete(notifications).where(inArray(notifications.userId, everyone));
      emailSpies.sendFeeRuleChangeEmail.mockClear();

      await tx.insert(financeFeeRuleConsents).values({
        institutionId: fixture.institution.id,
        feeRuleId: rule.id,
        consentedByUserId: fixture.ownerId,
        consentedByRole: "institution_owner",
        feeBasisPoints: 250,
        feeFlatAmount: 0,
        currency: "IDR",
      });
      await processFeeRuleChangeNoticeJob(makeNoticeJob(data));

      expect(await noticeRowsOf(tx, everyone)).toHaveLength(0);
      expect(emailSpies.sendFeeRuleChangeEmail).not.toHaveBeenCalled();
    });

    await inRollback(async (tx) => {
      const fixture = await seedAskedInstitution(tx);
      await seedNonAskingGlobalRule(tx);
      const rule = await saveRule(tx, fixture.operatorId, null, 250, dayOf(20), dayOf(0));
      await cancelFeeRule(fixture.operatorId, rule.id, asDatabase(tx), dayOf(5));

      await processFeeRuleChangeNoticeJob(
        makeNoticeJob({
          feeRuleId: rule.id,
          institutionId: fixture.institution.id,
          kind: "scheduled",
        }),
      );

      expect(await noticeRowsOf(tx, [fixture.ownerId, fixture.staffId])).toHaveLength(0);
      expect(emailSpies.sendFeeRuleChangeEmail).not.toHaveBeenCalled();
    });
  });

  it("tells nobody at an institution whose own rule stays in force at the start", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedAskedInstitution(tx);
      await seedNonAskingGlobalRule(tx);
      await saveRule(tx, fixture.operatorId, fixture.institution.id, 400, dayOf(18), dayOf(0));
      const rule = await saveRule(tx, fixture.operatorId, null, 250, dayOf(20), dayOf(0));

      await processFeeRuleChangeNoticeJob(
        makeNoticeJob({
          feeRuleId: rule.id,
          institutionId: fixture.institution.id,
          kind: "scheduled",
        }),
      );

      expect(await noticeRowsOf(tx, [fixture.ownerId, fixture.staffId])).toHaveLength(0);
      expect(emailSpies.sendFeeRuleChangeEmail).not.toHaveBeenCalled();
    });
  });

  it("tells the institutions of a cancelled rule that the change is off", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedAskedInstitution(tx);
      await seedNonAskingGlobalRule(tx);
      const rule = await saveRule(tx, fixture.operatorId, null, 250, dayOf(20), dayOf(0));
      await cancelFeeRule(fixture.operatorId, rule.id, asDatabase(tx), dayOf(5));

      await processFeeRuleChangeNoticeJob(
        makeNoticeJob({
          feeRuleId: rule.id,
          institutionId: fixture.institution.id,
          kind: "cancelled",
        }),
      );

      const rows = await noticeRowsOf(tx, [fixture.ownerId, fixture.staffId]);
      expect(rows).toHaveLength(2);
      for (const row of rows) {
        expect(row.title).toBe("Perubahan biaya layanan Lombakita dibatalkan");
        expect(row.body).toBe(
          "Biaya baru yang dijadwalkan mulai 21 Maret 2027 pukul 10.00 WIB tidak jadi berlaku. Biaya tetap 0%.",
        );
      }
    });
  });

  it("tells each institution of a person who runs two, once each", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedAskedInstitution(tx);
      await seedNonAskingGlobalRule(tx);
      const otherInstitution = await seedInstitution(tx);
      const otherStaff = await seedUser(tx, "other_staff");
      await giveMembership(tx, otherInstitution.id, fixture.ownerId, "institution_owner");
      await giveMembership(tx, otherInstitution.id, otherStaff.id, "institution_staff");
      await seedPaidLomba(tx, otherInstitution.id, "Lomba Esai");
      const rule = await saveRule(tx, fixture.operatorId, null, 250, dayOf(20), dayOf(0));

      await processFeeRuleChangeNoticeJob(
        makeNoticeJob({
          feeRuleId: rule.id,
          institutionId: fixture.institution.id,
          kind: "scheduled",
        }),
      );
      await processFeeRuleChangeNoticeJob(
        makeNoticeJob({
          feeRuleId: rule.id,
          institutionId: otherInstitution.id,
          kind: "scheduled",
        }),
      );

      expect(await noticeKeysOfRule(tx, rule.id)).toEqual(
        noticeKeys([fixture.institution.id, "scheduled"], [otherInstitution.id, "scheduled"]),
      );
      const ownerRows = await noticeRowsOf(tx, [fixture.ownerId]);
      expect(ownerRows).toHaveLength(2);
      const fromFirst = ownerRows.filter((row) =>
        row.body.includes(`Persetujuan berlaku untuk semua lomba ${fixture.institution.name}.`),
      );
      expect(fromFirst).toHaveLength(1);
      expect(fromFirst[0]?.body).toContain("Lomba yang terdampak: Lomba Puisi.");
      const fromSecond = ownerRows.filter((row) =>
        row.body.includes(`Persetujuan berlaku untuk semua lomba ${otherInstitution.name}.`),
      );
      expect(fromSecond).toHaveLength(1);
      expect(fromSecond[0]?.body).toContain("Lomba yang terdampak: Lomba Esai.");
      expect(await noticeRowsOf(tx, [fixture.staffId])).toHaveLength(1);
      expect(await noticeRowsOf(tx, [otherStaff.id])).toHaveLength(1);
      expect(emailSpies.sendFeeRuleChangeEmail).toHaveBeenCalledTimes(4);
    });
  });

  it("a job whose email failed after its rows were written tells on its retry", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedAskedInstitution(tx);
      await seedNonAskingGlobalRule(tx);
      const rule = await saveRule(tx, fixture.operatorId, null, 250, dayOf(20), dayOf(0));
      const recipients = [fixture.ownerId, fixture.staffId];
      emailSpies.sendFeeRuleChangeEmail.mockRejectedValueOnce(new Error("smtp down"));
      const job = makeNoticeJob({
        feeRuleId: rule.id,
        institutionId: fixture.institution.id,
        kind: "scheduled",
      });

      await expect(processFeeRuleChangeNoticeJob(job)).rejects.toThrow("smtp down");

      expect(await noticeRowsOf(tx, recipients)).toHaveLength(2);
      expect(await noticeKeysOfRule(tx, rule.id)).toEqual(
        noticeKeys([fixture.institution.id, "scheduled"]),
      );
      expect(job.data.inboxWritten).toBe(true);

      await expect(processFeeRuleChangeNoticeJob(makeNoticeJob(job.data))).resolves.toBeUndefined();

      expect(await noticeRowsOf(tx, recipients)).toHaveLength(2);
      expect(await noticeKeysOfRule(tx, rule.id)).toEqual(
        noticeKeys([fixture.institution.id, "scheduled"]),
      );
      expect(emailSpies.sendFeeRuleChangeEmail).toHaveBeenCalledTimes(3);
    });
  });

  it("a failed inbox write leaves no notice row, and the retry tells", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedAskedInstitution(tx);
      await seedNonAskingGlobalRule(tx);
      const rule = await saveRule(tx, fixture.operatorId, null, 250, dayOf(20), dayOf(0));
      const data: FeeRuleChangeNoticePayload = {
        feeRuleId: rule.id,
        institutionId: fixture.institution.id,
        kind: "scheduled",
      };
      const deleteStaffBeforeTransaction = async <Result>(
        callback: Parameters<typeof tx.transaction>[0],
      ): Promise<Result> => {
        await tx.delete(users).where(eq(users.id, fixture.staffId));
        return tx.transaction(callback) as Promise<Result>;
      };
      deliveryState.database = new Proxy(tx, {
        get: (target, property) =>
          property === "transaction"
            ? deleteStaffBeforeTransaction
            : Reflect.get(target, property, target),
      });
      const failedJob = makeNoticeJob(data);

      await expect(processFeeRuleChangeNoticeJob(failedJob)).rejects.toThrow();

      expect(await noticeKeysOfRule(tx, rule.id)).toEqual([]);
      expect(await noticeRowsOf(tx, [fixture.ownerId])).toHaveLength(0);
      expect(emailSpies.sendFeeRuleChangeEmail).toHaveBeenCalledTimes(0);
      expect(failedJob.data.inboxWritten).not.toBe(true);

      deliveryState.database = tx;
      await expect(processFeeRuleChangeNoticeJob(makeNoticeJob(data))).resolves.toBeUndefined();

      expect(await noticeKeysOfRule(tx, rule.id)).toEqual(
        noticeKeys([fixture.institution.id, "scheduled"]),
      );
      expect(await noticeRowsOf(tx, [fixture.ownerId])).toHaveLength(1);
      expect(emailSpies.sendFeeRuleChangeEmail).toHaveBeenCalledTimes(1);
    });
  });

  it("tells of the cancel of a rule it told of, once", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedAskedInstitution(tx);
      await seedNonAskingGlobalRule(tx);
      const rule = await saveRule(tx, fixture.operatorId, null, 250, dayOf(20), dayOf(0));
      const recipients = [fixture.ownerId, fixture.staffId];
      await processFeeRuleChangeNoticeJob(
        makeNoticeJob({
          feeRuleId: rule.id,
          institutionId: fixture.institution.id,
          kind: "scheduled",
        }),
      );
      expect(await noticeRowsOf(tx, recipients)).toHaveLength(2);
      await cancelFeeRule(fixture.operatorId, rule.id, asDatabase(tx), dayOf(5));

      await processFeeRuleChangeNoticeJob(
        makeNoticeJob({
          feeRuleId: rule.id,
          institutionId: fixture.institution.id,
          kind: "cancelled",
        }),
      );
      await processFeeRuleChangeNoticeJob(
        makeNoticeJob({
          feeRuleId: rule.id,
          institutionId: fixture.institution.id,
          kind: "cancelled",
        }),
      );

      const rows = await noticeRowsOf(tx, recipients);
      expect(rows).toHaveLength(4);
      expect(
        rows.filter((row) => row.title === "Perubahan biaya layanan Lombakita dibatalkan"),
      ).toHaveLength(2);
      expect(emailSpies.sendFeeRuleChangeEmail).toHaveBeenCalledTimes(4);
      expect(await noticeKeysOfRule(tx, rule.id)).toEqual(
        noticeKeys([fixture.institution.id, "cancelled"], [fixture.institution.id, "scheduled"]),
      );
    });
  });

  it("the fanout queues one notice per asked institution and none for a cancelled rule", async () => {
    await inRollback(async (tx) => {
      await silenceExistingInstitutions(tx);
      const fixture = await seedAskedInstitution(tx);
      const otherInstitution = await seedInstitution(tx);
      await seedPaidLomba(tx, otherInstitution.id, "Lomba Lain");
      const rule = await saveRule(tx, fixture.operatorId, null, 250, dayOf(20), dayOf(0));
      const fanout = {
        id: "job-fanout",
        data: { feeRuleId: rule.id },
      } as unknown as FeeRuleChangeFanoutJob;

      await processFeeRuleChangeFanoutJob(fanout);

      expect(enqueueSpies.enqueueFeeRuleChangeNotice).toHaveBeenCalledTimes(2);
      expect(enqueueSpies.enqueueFeeRuleChangeNotice).toHaveBeenCalledWith({
        feeRuleId: rule.id,
        institutionId: fixture.institution.id,
        kind: "scheduled",
      });
      expect(enqueueSpies.enqueueFeeRuleChangeNotice).toHaveBeenCalledWith({
        feeRuleId: rule.id,
        institutionId: otherInstitution.id,
        kind: "scheduled",
      });

      enqueueSpies.enqueueFeeRuleChangeNotice.mockClear();
      await cancelFeeRule(fixture.operatorId, rule.id, asDatabase(tx), dayOf(5));
      await processFeeRuleChangeFanoutJob(fanout);

      expect(enqueueSpies.enqueueFeeRuleChangeNotice).not.toHaveBeenCalled();
    });
  });
});
