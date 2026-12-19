// @vitest-environment node
//
// WHICH INSTITUTIONS A FEE RULE ASKS, measured on a real Postgres. Every case runs inside a
// transaction that is always rolled back and is passed as the db argument. A global rule asks every
// institution it is the rule in force for, so each case first gives every institution already in the
// local database a rule of its own that does not ask. The list a case asserts then depends only on
// the fixtures it plants.

import { afterAll, describe, expect, it } from "vitest";
import { TransactionRollbackError, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  competitionCategoryFeeWaves,
  competitions,
  financeFeeRuleConsents,
  financeFeeRules,
  institutions,
  users,
} from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { cancelFeeRule } from "@/server/finance/fee-rule-cancel";
import {
  countFeeRuleConsents,
  listInstitutionsAskedByRule,
} from "@/server/finance/fee-rule-audience";
import { createFeeRule, type CreateFeeRuleInput } from "@/server/finance/fee-rule-service";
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
const T = new Date("2027-03-01T03:00:00.000Z");
const dayOf = (n: number): Date => new Date(T.getTime() + n * DAY_MS);

const asDatabase = (tx: Tx): Database => tx as unknown as Database;

const silenceExistingInstitutions = async (tx: Tx): Promise<void> => {
  await tx.execute(sql`
    INSERT INTO finance_fee_rules (institution_id, currency, basis_points, flat_amount, effective_from, asks_consent)
    SELECT id, 'IDR', 0, 0, ${dayOf(-30).toISOString()}::timestamptz, false FROM institutions
  `);
};

const seedFinanceOperator = async (tx: Tx): Promise<string> => {
  const id = uniqueSuffix();
  const [operator] = await tx
    .insert(users)
    .values({
      email: `audience_ops_${id}@example.test`,
      username: `audience_ops_${id}`,
      role: "finance_ops",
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
      slug: `audience-inst-${id}`,
      displayName: `Audience Fixture ${id}`,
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
      slug: `audience-lomba-${id}`,
      title: `Lomba Audiens ${id}`,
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

const seedStaffRepostWithPaidWave = async (tx: Tx, institutionId: string): Promise<void> => {
  const [repost] = await tx
    .insert(competitions)
    .values({
      institutionId,
      slug: `audience-repost-${uniqueSuffix()}`,
      title: "Lomba Repost",
      status: "published",
      channel: "staff_repost",
      organizerDisplayName: "Penyelenggara Contoh",
      sourcePlatform: "instagram",
      sourceAccount: "@penyelenggara",
      sourceTakenOn: "2026-12-01",
      originalPostUrl: `https://example.test/${uniqueSuffix()}`,
      originalPostUrlKey: `example.test/${uniqueSuffix()}`,
      registrationUrl: `https://example.test/${uniqueSuffix()}`,
      registrationUrlKey: `example.test/${uniqueSuffix()}`,
      registrationEndAt: dayOf(60),
      registrationEndHasTime: true,
      location: "online",
    })
    .returning({ id: competitions.id });
  const [cabang] = await tx
    .insert(competitionCategories)
    .values({
      competitionId: repost!.id,
      position: 0,
      title: "Cabang Repost",
      registrationEndAt: dayOf(60),
      registrationEndHasTime: true,
    })
    .returning({ id: competitionCategories.id });
  await tx
    .insert(competitionCategoryFeeWaves)
    .values({ categoryId: cabang!.id, position: 0, amount: 150_000, endsOn: null });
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

describe.skipIf(skipWithoutDatabase)("which institutions a fee rule asks (real database)", () => {
  it("asks the institutions whose rule in force changes at the start", async () => {
    await inRollback(async (tx) => {
      await silenceExistingInstitutions(tx);
      const actorUserId = await seedFinanceOperator(tx);
      const institutionA = await seedInstitution(tx);
      const institutionB = await seedInstitution(tx);
      const institutionC = await seedInstitution(tx);
      const institutionD = await seedInstitution(tx);
      const institutionE = await seedInstitution(tx);
      const institutionF = await seedInstitution(tx);
      await seedPaidLomba(tx, institutionA);
      await seedPaidLomba(tx, institutionB);
      await seedWaveOfZeroOnlyLomba(tx, institutionC);
      await seedPaidLomba(tx, institutionD, { registrationEndAt: dayOf(19) });
      await seedStaffRepostWithPaidWave(tx, institutionE);
      await seedPaidLomba(tx, institutionF, { status: "draft" });
      await saveRule(tx, actorUserId, institutionB, dayOf(18), dayOf(0));
      const global = await saveRule(tx, actorUserId, null, dayOf(20), dayOf(0));

      const asked = await listInstitutionsAskedByRule(global, asDatabase(tx));

      expect(asked).toEqual([institutionA]);
    });
  });

  it("asks the institution of its own rule only when it has an open paid lomba at the start", async () => {
    await inRollback(async (tx) => {
      await silenceExistingInstitutions(tx);
      const actorUserId = await seedFinanceOperator(tx);
      const institutionA = await seedInstitution(tx);
      const institutionC = await seedInstitution(tx);
      await seedPaidLomba(tx, institutionA);
      await seedWaveOfZeroOnlyLomba(tx, institutionC);
      const ruleOfA = await saveRule(tx, actorUserId, institutionA, dayOf(20), dayOf(0));
      const ruleOfC = await saveRule(tx, actorUserId, institutionC, dayOf(20), dayOf(0));

      expect(await listInstitutionsAskedByRule(ruleOfA, asDatabase(tx))).toEqual([institutionA]);
      expect(await listInstitutionsAskedByRule(ruleOfC, asDatabase(tx))).toEqual([]);
    });
  });

  it("asks nobody under a rule that does not ask, or a cancelled one", async () => {
    await inRollback(async (tx) => {
      await silenceExistingInstitutions(tx);
      const actorUserId = await seedFinanceOperator(tx);
      const institutionA = await seedInstitution(tx);
      await seedPaidLomba(tx, institutionA);
      const [notAsking] = await tx
        .insert(financeFeeRules)
        .values({
          institutionId: null,
          currency: "IDR",
          basisPoints: 250,
          flatAmount: 0,
          effectiveFrom: dayOf(20),
          asksConsent: false,
        })
        .returning();
      const global = await saveRule(tx, actorUserId, null, dayOf(25), dayOf(0));
      await cancelFeeRule(actorUserId, global.id, asDatabase(tx), dayOf(5));

      expect(await listInstitutionsAskedByRule(notAsking!, asDatabase(tx))).toEqual([]);
      expect(await listInstitutionsAskedByRule(global, asDatabase(tx))).toEqual([]);
    });
  });

  it("a rule replaced before its start asks nobody", async () => {
    await inRollback(async (tx) => {
      await silenceExistingInstitutions(tx);
      const actorUserId = await seedFinanceOperator(tx);
      const institutionA = await seedInstitution(tx);
      await seedPaidLomba(tx, institutionA);
      const first = await saveRule(tx, actorUserId, null, dayOf(20), dayOf(0));
      const second = await saveRule(tx, actorUserId, null, dayOf(20), dayOf(1));
      // now() is one instant inside the test transaction, so the second rule is written one second
      // later by hand, or the tiebreak between the two falls to the random id.
      await tx
        .update(financeFeeRules)
        .set({ createdAt: new Date(first.createdAt.getTime() + 1000) })
        .where(eq(financeFeeRules.id, second.id));

      expect(await listInstitutionsAskedByRule(first, asDatabase(tx))).toEqual([]);
      expect(await listInstitutionsAskedByRule(second, asDatabase(tx))).toEqual([institutionA]);
    });
  });

  it("counts the institutions that consented", async () => {
    await inRollback(async (tx) => {
      await silenceExistingInstitutions(tx);
      const actorUserId = await seedFinanceOperator(tx);
      const institutionA = await seedInstitution(tx);
      const institutionB = await seedInstitution(tx);
      const global = await saveRule(tx, actorUserId, null, dayOf(20), dayOf(0));
      await tx.insert(financeFeeRuleConsents).values({
        institutionId: institutionA,
        feeRuleId: global.id,
        consentedByUserId: actorUserId,
        consentedByRole: "institution_owner",
        feeBasisPoints: 250,
        feeFlatAmount: 0,
        currency: "IDR",
      });

      expect(
        await countFeeRuleConsents(global.id, [institutionA, institutionB], asDatabase(tx)),
      ).toBe(1);
      expect(await countFeeRuleConsents(global.id, [], asDatabase(tx))).toBe(0);
    });
  });
});
