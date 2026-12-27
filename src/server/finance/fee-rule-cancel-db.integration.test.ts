// @vitest-environment node
//
// THE CANCEL OF A SCHEDULED FEE RULE, measured on a real Postgres. Every case runs inside a
// transaction that is always rolled back and is passed as the db argument. A global rule asks every
// institution it is the rule in force for, so each case that asserts an exact list first gives every
// institution already in the local database a rule of its own that does not ask.

import { afterAll, describe, expect, it } from "vitest";
import { TransactionRollbackError, and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  competitionCategoryFeeWaves,
  competitions,
  financeFeeRuleCancellations,
  financeFeeRules,
  institutionMemberships,
  institutions,
  platformOpsAuditLogs,
  users,
} from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { cancelFeeRule } from "@/server/finance/fee-rule-cancel";
import {
  createFeeRule,
  resolveFeeRule,
  type CreateFeeRuleInput,
} from "@/server/finance/fee-rule-service";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";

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
const MINUTE_MS = 60 * 1000;
const T = new Date("2027-03-01T03:00:00.000Z");
const dayOf = (n: number): Date => new Date(T.getTime() + n * DAY_MS);

const CANCEL_EVENT = "finance_fee_rule_cancelled";

const asDatabase = (tx: Tx): Database => tx as unknown as Database;

const silenceExistingInstitutions = async (tx: Tx): Promise<void> => {
  await tx.execute(sql`
    INSERT INTO finance_fee_rules (institution_id, currency, basis_points, flat_amount, effective_from, asks_consent)
    SELECT id, 'IDR', 0, 0, ${dayOf(-30).toISOString()}::timestamptz, false FROM institutions
  `);
};

const seedOperator = async (
  tx: Tx,
  role: "platform_ops" | "finance_ops" = "finance_ops",
): Promise<string> => {
  const id = uniqueSuffix();
  const [operator] = await tx
    .insert(users)
    .values({
      email: `cancel_ops_${id}@example.test`,
      username: `cancel_ops_${id}`,
      role,
      candidateVerifiedAt: T,
    })
    .returning({ id: users.id });
  return operator!.id;
};

const seedInstitution = async (tx: Tx): Promise<string> => {
  const id = uniqueSuffix();
  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `cancel-inst-${id}`,
      displayName: `Cancel Fixture ${id}`,
      institutionType: "personal",
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id });
  return institution!.id;
};

const seedPaidLomba = async (
  tx: Tx,
  institutionId: string,
  extra: Partial<typeof competitions.$inferInsert> = {},
): Promise<string> => {
  const id = uniqueSuffix();
  const [competition] = await tx
    .insert(competitions)
    .values({
      institutionId,
      slug: `cancel-lomba-${id}`,
      title: `Lomba Pembatalan ${id}`,
      status: "published",
      mode: "individual",
      registrationEndAt: dayOf(60),
      feeAmount: 150_000,
      feeCurrency: "IDR",
      paymentWindowDays: 3,
      ...extra,
    })
    .returning({ id: competitions.id });
  await plantCabangFromCompetition(tx, competition!.id);
  return competition!.id;
};

const seedWaveOfZeroOnlyLomba = async (tx: Tx, institutionId: string): Promise<void> => {
  const competitionId = await seedPaidLomba(tx, institutionId, { feeAmount: 0 });
  const [cabang] = await tx
    .select({ id: competitionCategories.id })
    .from(competitionCategories)
    .where(eq(competitionCategories.competitionId, competitionId));
  await tx
    .insert(competitionCategoryFeeWaves)
    .values({ categoryId: cabang!.id, position: 0, amount: 0, endsOn: null });
};

const askingRuleInput = (institutionId: string | null, startsAt: Date): CreateFeeRuleInput => ({
  institutionId,
  currency: "IDR",
  basisPoints: 250,
  flatAmount: 0,
  minimumFeeAmount: null,
  maximumFeeAmount: null,
  effectiveFrom: startsAt,
  effectiveTo: null,
});

const saveRule = (
  tx: Tx,
  actorUserId: string,
  institutionId: string | null,
  startsAt: Date,
  savedAt: Date,
) => createFeeRule(actorUserId, askingRuleInput(institutionId, startsAt), asDatabase(tx), savedAt);

const cancellationsOf = async (tx: Tx, feeRuleId: string) =>
  tx
    .select()
    .from(financeFeeRuleCancellations)
    .where(eq(financeFeeRuleCancellations.feeRuleId, feeRuleId));

const cancelAuditRowsOf = async (tx: Tx, actorUserId: string) =>
  tx
    .select()
    .from(platformOpsAuditLogs)
    .where(
      and(
        eq(platformOpsAuditLogs.eventType, CANCEL_EVENT),
        eq(platformOpsAuditLogs.actorUserId, actorUserId),
      ),
    );

const ruleRowOf = async (tx: Tx, feeRuleId: string) => {
  const [row] = await tx.select().from(financeFeeRules).where(eq(financeFeeRules.id, feeRuleId));
  return row;
};

const seedTwoRulesOfOneInstitutionWithTheSameStart = async (tx: Tx) => {
  await silenceExistingInstitutions(tx);
  const actorUserId = await seedOperator(tx);
  const institutionX = await seedInstitution(tx);
  await seedPaidLomba(tx, institutionX);
  const ruleI2 = await saveRule(tx, actorUserId, institutionX, dayOf(20), dayOf(0));
  const ruleI1 = await saveRule(tx, actorUserId, institutionX, dayOf(20), dayOf(1));
  return { actorUserId, institutionX, ruleI1, ruleI2 };
};

describe.skipIf(skipWithoutDatabase)("cancelling a scheduled fee rule (real database)", () => {
  it("cancels a scheduled rule with one row and one audit row, leaving the rule as it was", async () => {
    await inRollback(async (tx) => {
      await silenceExistingInstitutions(tx);
      const actorUserId = await seedOperator(tx);
      const institutionA = await seedInstitution(tx);
      await seedPaidLomba(tx, institutionA);
      const global = await saveRule(tx, actorUserId, null, dayOf(20), dayOf(0));
      const ruleBefore = await ruleRowOf(tx, global.id);

      await cancelFeeRule(actorUserId, global.id, asDatabase(tx), dayOf(5));

      const cancellations = await cancellationsOf(tx, global.id);
      expect(cancellations).toHaveLength(1);
      expect(cancellations[0]?.cancelledAt).toEqual(dayOf(5));
      expect(cancellations[0]?.cancelledByUserId).toBe(actorUserId);
      expect(await ruleRowOf(tx, global.id)).toEqual(ruleBefore);

      const audits = await cancelAuditRowsOf(tx, actorUserId);
      expect(audits).toHaveLength(1);
      expect((audits[0]?.metadata as { feeRuleId?: string }).feeRuleId).toBe(global.id);

      const inForce = await resolveFeeRule(institutionA, dayOf(21), asDatabase(tx));
      expect(inForce?.id).not.toBe(global.id);
    });
  });

  it("refuses a rule that has started, or is already cancelled, and writes nothing", async () => {
    await inRollback(async (tx) => {
      await silenceExistingInstitutions(tx);
      const actorUserId = await seedOperator(tx);
      const [started] = await tx
        .insert(financeFeeRules)
        .values({
          institutionId: null,
          currency: "IDR",
          basisPoints: 250,
          flatAmount: 0,
          effectiveFrom: dayOf(-1),
          asksConsent: true,
        })
        .returning();

      await expect(
        cancelFeeRule(actorUserId, started!.id, asDatabase(tx), dayOf(0)),
      ).rejects.toMatchObject({ code: "fee_rule_not_cancellable", status: 409 });
      expect(await cancellationsOf(tx, started!.id)).toHaveLength(0);
      expect(await cancelAuditRowsOf(tx, actorUserId)).toHaveLength(0);

      const global = await saveRule(tx, actorUserId, null, dayOf(20), dayOf(0));
      await cancelFeeRule(actorUserId, global.id, asDatabase(tx), dayOf(5));

      await expect(
        cancelFeeRule(actorUserId, global.id, asDatabase(tx), dayOf(6)),
      ).rejects.toMatchObject({ code: "fee_rule_not_cancellable", status: 409 });

      const cancellations = await cancellationsOf(tx, global.id);
      expect(cancellations).toHaveLength(1);
      expect(cancellations[0]?.cancelledAt).toEqual(dayOf(5));
      expect(await cancelAuditRowsOf(tx, actorUserId)).toHaveLength(1);
    });
  });

  it("refuses a cancel within one hour of the start", async () => {
    await inRollback(async (tx) => {
      await silenceExistingInstitutions(tx);
      const actorUserId = await seedOperator(tx);
      const global = await saveRule(tx, actorUserId, null, dayOf(20), dayOf(0));
      const nowValues = [
        new Date(dayOf(20).getTime() - 59 * MINUTE_MS),
        new Date(dayOf(20).getTime() - 60 * MINUTE_MS),
      ];

      for (const now of nowValues) {
        await expect(
          cancelFeeRule(actorUserId, global.id, asDatabase(tx), now),
        ).rejects.toMatchObject({ code: "fee_rule_cancel_too_late", status: 409 });
        expect(await cancellationsOf(tx, global.id)).toHaveLength(0);
        expect(await cancelAuditRowsOf(tx, actorUserId)).toHaveLength(0);
      }
    });
  });

  it("refuses a platform_ops account and an operator tied to the institution", async () => {
    await inRollback(async (tx) => {
      await silenceExistingInstitutions(tx);
      const financeOperator = await seedOperator(tx);
      const platformOperator = await seedOperator(tx, "platform_ops");
      const tiedOperator = await seedOperator(tx);
      const institutionId = await seedInstitution(tx);
      await tx.insert(institutionMemberships).values({
        institutionId,
        userId: tiedOperator,
        membershipRole: "institution_member",
        status: "active",
      });
      const global = await saveRule(tx, financeOperator, null, dayOf(20), dayOf(0));
      const institutionRule = await saveRule(
        tx,
        financeOperator,
        institutionId,
        dayOf(20),
        dayOf(0),
      );

      await expect(
        cancelFeeRule(platformOperator, global.id, asDatabase(tx), dayOf(5)),
      ).rejects.toMatchObject({ code: "operator_actor_not_platform_ops", status: 403 });
      await expect(
        cancelFeeRule(tiedOperator, institutionRule.id, asDatabase(tx), dayOf(5)),
      ).rejects.toMatchObject({ code: "operator_actor_conflicted", status: 403 });

      expect(await cancellationsOf(tx, global.id)).toHaveLength(0);
      expect(await cancellationsOf(tx, institutionRule.id)).toHaveLength(0);
      for (const operatorId of [financeOperator, platformOperator, tiedOperator]) {
        expect(await cancelAuditRowsOf(tx, operatorId)).toHaveLength(0);
      }
    });
  });

  it("refuses the cancel of an institution rule that would expose an asking rule within 14 days", async () => {
    await inRollback(async (tx) => {
      await silenceExistingInstitutions(tx);
      const actorUserId = await seedOperator(tx);
      const institutionA = await seedInstitution(tx);
      await seedPaidLomba(tx, institutionA);
      const ruleX = await saveRule(tx, actorUserId, institutionA, dayOf(20), dayOf(0));
      await saveRule(tx, actorUserId, null, dayOf(25), dayOf(5));

      const refusal = await cancelFeeRule(actorUserId, ruleX.id, asDatabase(tx), dayOf(12)).catch(
        (error: unknown) => error as Error,
      );

      expect(refusal).toMatchObject({ code: "fee_rule_cancel_exposes_rule", status: 409 });
      expect((refusal as Error).message).toContain("global");
      expect((refusal as Error).message).toContain(
        "yang mulai 26 Maret 2027 pukul 10.00 WIB berlaku untuk institusi ini",
      );
      expect(await cancellationsOf(tx, ruleX.id)).toHaveLength(0);
      expect(await cancelAuditRowsOf(tx, actorUserId)).toHaveLength(0);
    });
  });

  it("refuses a cancel at 14:00:01 WIB of a rule that starts at 15:00 WIB, and takes one at 13:59:59 WIB", async () => {
    await inRollback(async (tx) => {
      await silenceExistingInstitutions(tx);
      const actorUserId = await seedOperator(tx);
      const institutionA = await seedInstitution(tx);
      await seedPaidLomba(tx, institutionA);
      const global = await saveRule(
        tx,
        actorUserId,
        null,
        new Date("2027-03-21T08:00:00.000Z"),
        dayOf(0),
      );

      await expect(
        cancelFeeRule(actorUserId, global.id, asDatabase(tx), new Date("2027-03-21T07:00:01.000Z")),
      ).rejects.toMatchObject({ code: "fee_rule_cancel_too_late", status: 409 });
      expect(await cancellationsOf(tx, global.id)).toHaveLength(0);
      expect(await cancelAuditRowsOf(tx, actorUserId)).toHaveLength(0);

      await cancelFeeRule(
        actorUserId,
        global.id,
        asDatabase(tx),
        new Date("2027-03-21T06:59:59.000Z"),
      );

      expect(await cancellationsOf(tx, global.id)).toHaveLength(1);
    });
  });

  it("refuses a cancel that leaves an asking global rule one minute short of 14 times 24 hours away", async () => {
    await inRollback(async (tx) => {
      await silenceExistingInstitutions(tx);
      const actorUserId = await seedOperator(tx);
      const institutionA = await seedInstitution(tx);
      await seedPaidLomba(tx, institutionA);
      const ruleX = await saveRule(tx, actorUserId, institutionA, dayOf(20), dayOf(0));
      await saveRule(tx, actorUserId, null, new Date("2027-03-26T08:00:00.000Z"), dayOf(5));

      const refusal = await cancelFeeRule(
        actorUserId,
        ruleX.id,
        asDatabase(tx),
        new Date("2027-03-12T08:01:00.000Z"),
      ).catch((error: unknown) => error as Error);

      expect(refusal).toMatchObject({ code: "fee_rule_cancel_exposes_rule", status: 409 });
      expect((refusal as Error).message).toContain(
        "yang mulai 26 Maret 2027 pukul 15.00 WIB berlaku untuk institusi ini",
      );
      expect(await cancellationsOf(tx, ruleX.id)).toHaveLength(0);
    });
  });

  it("takes a cancel that leaves an asking global rule exactly 14 times 24 hours away", async () => {
    await inRollback(async (tx) => {
      await silenceExistingInstitutions(tx);
      const actorUserId = await seedOperator(tx);
      const institutionA = await seedInstitution(tx);
      await seedPaidLomba(tx, institutionA);
      const ruleX = await saveRule(tx, actorUserId, institutionA, dayOf(20), dayOf(0));
      const globalG2 = await saveRule(
        tx,
        actorUserId,
        null,
        new Date("2027-03-26T08:00:00.000Z"),
        dayOf(5),
      );

      const cancellation = await cancelFeeRule(
        actorUserId,
        ruleX.id,
        asDatabase(tx),
        new Date("2027-03-12T08:00:00.000Z"),
      );

      expect(cancellation.takeovers).toEqual([
        { feeRuleId: globalG2.id, institutionId: institutionA },
      ]);
    });
  });

  it("cancels an institution rule before the institution's own later rule, and names no takeover", async () => {
    await inRollback(async (tx) => {
      await silenceExistingInstitutions(tx);
      const actorUserId = await seedOperator(tx);
      const institutionX = await seedInstitution(tx);
      await seedPaidLomba(tx, institutionX);
      const ruleI1 = await saveRule(tx, actorUserId, institutionX, dayOf(10), dayOf(-10));
      await saveRule(tx, actorUserId, institutionX, dayOf(20), dayOf(0));

      const cancellation = await cancelFeeRule(actorUserId, ruleI1.id, asDatabase(tx), dayOf(8));

      expect(cancellation.takeovers).toEqual([]);
      expect(cancellation.toldInstitutionIds).toEqual([institutionX]);
      expect(await cancellationsOf(tx, ruleI1.id)).toHaveLength(1);
    });
  });

  it("names the rule that takes over when the cancel gives 14 days or more", async () => {
    await inRollback(async (tx) => {
      await silenceExistingInstitutions(tx);
      const actorUserId = await seedOperator(tx);
      const institutionA = await seedInstitution(tx);
      await seedPaidLomba(tx, institutionA);
      const ruleX = await saveRule(tx, actorUserId, institutionA, dayOf(20), dayOf(0));
      const globalG2 = await saveRule(tx, actorUserId, null, dayOf(25), dayOf(5));

      const cancellation = await cancelFeeRule(actorUserId, ruleX.id, asDatabase(tx), dayOf(10));

      expect(cancellation.takeovers).toEqual([
        { feeRuleId: globalG2.id, institutionId: institutionA },
      ]);
      expect(cancellation.toldInstitutionIds).toEqual([institutionA]);
    });
  });

  it("counts a rule of the institution with the same start as the rule a cancel exposes", async () => {
    await inRollback(async (tx) => {
      const { actorUserId, ruleI1 } = await seedTwoRulesOfOneInstitutionWithTheSameStart(tx);

      const refusal = await cancelFeeRule(actorUserId, ruleI1.id, asDatabase(tx), dayOf(8)).catch(
        (error: unknown) => error as Error,
      );

      expect(refusal).toMatchObject({ code: "fee_rule_cancel_exposes_rule", status: 409 });
      expect((refusal as Error).message).toBe(
        "Membatalkan aturan ini membuat aturan institusi ini 2,5% yang mulai 21 Maret 2027 pukul 10.00 WIB berlaku untuk institusi ini kurang dari 14 hari setelah pembatalan, sehingga institusi tidak sempat menyetujui.",
      );
      expect(refusal).toHaveProperty("details", {
        exposedRule: {
          scope: "institution",
          terms: {
            basisPoints: 250,
            flatAmount: 0,
            minimumFeeAmount: null,
            maximumFeeAmount: null,
            currency: "IDR",
          },
          effectiveFrom: "2027-03-21T03:00:00.000Z",
        },
      });
      expect(await cancellationsOf(tx, ruleI1.id)).toHaveLength(0);
      expect(await cancelAuditRowsOf(tx, actorUserId)).toHaveLength(0);
    });

    await inRollback(async (tx) => {
      const { actorUserId, institutionX, ruleI1, ruleI2 } =
        await seedTwoRulesOfOneInstitutionWithTheSameStart(tx);

      const cancellation = await cancelFeeRule(actorUserId, ruleI1.id, asDatabase(tx), dayOf(5));

      expect(cancellation.takeovers).toEqual([
        { feeRuleId: ruleI2.id, institutionId: institutionX },
      ]);
      expect(await cancellationsOf(tx, ruleI1.id)).toHaveLength(1);
    });
  });

  it("does not count the same-start rule that wins the tie, so the earlier-saved rule is cancelled with no takeover", async () => {
    await inRollback(async (tx) => {
      const { actorUserId, ruleI1, ruleI2 } =
        await seedTwoRulesOfOneInstitutionWithTheSameStart(tx);

      const cancellation = await cancelFeeRule(actorUserId, ruleI2.id, asDatabase(tx), dayOf(8));

      expect(cancellation.takeovers).toEqual([]);
      expect(cancellation.toldInstitutionIds).toEqual([]);
      expect(await cancellationsOf(tx, ruleI2.id)).toHaveLength(1);
      expect(await cancellationsOf(tx, ruleI1.id)).toHaveLength(0);
      expect(await cancelAuditRowsOf(tx, actorUserId)).toHaveLength(1);
    });
  });

  it("tells every institution the rule asked, and no other", async () => {
    await inRollback(async (tx) => {
      await silenceExistingInstitutions(tx);
      const actorUserId = await seedOperator(tx);
      const institutionA = await seedInstitution(tx);
      const institutionA2 = await seedInstitution(tx);
      const institutionB = await seedInstitution(tx);
      const institutionC = await seedInstitution(tx);
      await seedPaidLomba(tx, institutionA);
      await seedPaidLomba(tx, institutionA2);
      await seedPaidLomba(tx, institutionB);
      await seedWaveOfZeroOnlyLomba(tx, institutionC);
      await saveRule(tx, actorUserId, institutionB, dayOf(18), dayOf(0));
      const global = await saveRule(tx, actorUserId, null, dayOf(20), dayOf(0));

      const cancellation = await cancelFeeRule(actorUserId, global.id, asDatabase(tx), dayOf(5));

      expect(cancellation.toldInstitutionIds).toEqual([institutionA, institutionA2].sort());
      expect(cancellation.takeovers).toEqual([]);
    });
  });
});
