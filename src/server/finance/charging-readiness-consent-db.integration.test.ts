// @vitest-environment node
//
// The consent condition of the charging readiness answer, against a real Postgres. Every case runs
// inside a transaction that is always rolled back, and the transaction is passed as the db
// argument.

import { afterAll, describe, expect, it } from "vitest";
import { TransactionRollbackError } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/server/db/schema";
import {
  competitionCategoryFeeWaves,
  competitions,
  financeFeeDisclosureAcknowledgements,
  financeFeeRuleConsents,
  financeFeeRules,
  institutionPaymentInstructions,
  institutions,
  users,
} from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { resolveChargingReadiness } from "@/server/finance/charging-readiness";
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

const READY = { ready: true, blockers: [] };
const CONSENT_MISSING = { ready: false, blockers: ["fee_rule_consent_missing"] };

const asDatabase = (tx: Tx): Database => tx as unknown as Database;

const seedUser = async (tx: Tx): Promise<string> => {
  const id = uniqueSuffix();
  const [user] = await tx
    .insert(users)
    .values({
      email: `readiness_consent_${id}@example.test`,
      username: `readiness_consent_${id}`,
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  return user!.id;
};

const seedInstitution = async (tx: Tx, { asksConsent }: { asksConsent: boolean }) => {
  const id = uniqueSuffix();
  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `readiness-consent-inst-${id}`,
      displayName: `Readiness Consent Fixture ${id}`,
      institutionType: "personal",
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id });

  await tx.insert(institutionPaymentInstructions).values({
    institutionId: institution!.id,
    bankName: "Bank Contoh",
    accountNumber: "1234567890",
    accountHolderName: "Panitia Lomba",
  });

  const [rule] = await tx
    .insert(financeFeeRules)
    .values({
      institutionId: institution!.id,
      currency: "IDR",
      basisPoints: 250,
      flatAmount: 0,
      effectiveFrom: new Date(Date.now() - DAY_MS),
      asksConsent,
    })
    .returning({ id: financeFeeRules.id });

  return { institutionId: institution!.id, feeRuleId: rule!.id };
};

type SeededLomba = { id: string; cabangId: string };

const seedPaidLomba = async (
  tx: Tx,
  institutionId: string,
  extra: Partial<typeof competitions.$inferInsert> = {},
): Promise<SeededLomba> => {
  const id = uniqueSuffix();
  const [competition] = await tx
    .insert(competitions)
    .values({
      institutionId,
      slug: `readiness-consent-lomba-${id}`,
      title: `Lomba Kesiapan ${id}`,
      status: "published",
      mode: "individual",
      registrationEndAt: new Date(Date.now() + 30 * DAY_MS),
      feeAmount: 150_000,
      feeCurrency: "IDR",
      paymentWindowDays: 3,
      ...extra,
    })
    .returning({ id: competitions.id });
  const cabangId = await plantCabangFromCompetition(tx, competition!.id);
  return { id: competition!.id, cabangId };
};

const consentTo = async (
  tx: Tx,
  institutionId: string,
  feeRuleId: string,
  userId: string,
): Promise<void> => {
  await tx.insert(financeFeeRuleConsents).values({
    institutionId,
    feeRuleId,
    consentedByUserId: userId,
    consentedByRole: "institution_owner",
    feeBasisPoints: 250,
    feeFlatAmount: 0,
    currency: "IDR",
  });
};

const acknowledge = async (
  tx: Tx,
  institutionId: string,
  lomba: SeededLomba,
  feeRuleId: string,
  userId: string,
): Promise<void> => {
  await tx.insert(financeFeeDisclosureAcknowledgements).values({
    competitionId: lomba.id,
    categoryId: lomba.cabangId,
    institutionId,
    acknowledgedByUserId: userId,
    acknowledgedByRole: "institution_owner",
    feeRuleId,
    feeBasisPoints: 250,
    feeFlatAmount: 0,
    feeAmount: 150_000,
    feeCurrency: "IDR",
  });
};

const readinessFor = (tx: Tx, institutionId: string, competitionId: string | null) =>
  competitionId === null
    ? resolveChargingReadiness(institutionId, new Date(), asDatabase(tx))
    : resolveChargingReadiness(institutionId, new Date(), asDatabase(tx), competitionId);

describe.skipIf(skipWithoutDatabase)(
  "charging readiness and fee rule consent (real database)",
  () => {
    it("names the missing consent for the lomba createPayment would refuse", async () => {
      await inRollback(async (tx) => {
        const { institutionId } = await seedInstitution(tx, { asksConsent: true });
        const lomba = await seedPaidLomba(tx, institutionId);

        expect(await readinessFor(tx, institutionId, lomba.id)).toEqual(CONSENT_MISSING);
      });
    });

    it("is ready for a lomba whose acknowledgement names the rule", async () => {
      await inRollback(async (tx) => {
        const { institutionId, feeRuleId } = await seedInstitution(tx, { asksConsent: true });
        const userId = await seedUser(tx);
        const lombaA = await seedPaidLomba(tx, institutionId);
        const lombaB = await seedPaidLomba(tx, institutionId);
        await acknowledge(tx, institutionId, lombaB, feeRuleId, userId);

        expect(await readinessFor(tx, institutionId, lombaB.id)).toEqual(READY);
        expect(await readinessFor(tx, institutionId, lombaA.id)).toEqual(CONSENT_MISSING);
      });
    });

    it("is ready once the institution has consented", async () => {
      await inRollback(async (tx) => {
        const { institutionId, feeRuleId } = await seedInstitution(tx, { asksConsent: true });
        const userId = await seedUser(tx);
        const lomba = await seedPaidLomba(tx, institutionId);
        await consentTo(tx, institutionId, feeRuleId, userId);

        expect(await readinessFor(tx, institutionId, lomba.id)).toEqual(READY);
      });
    });

    it("the institution-wide answer counts only open paid lombas", async () => {
      await inRollback(async (tx) => {
        const first = await seedInstitution(tx, { asksConsent: true });
        await seedPaidLomba(tx, first.institutionId);

        expect(await readinessFor(tx, first.institutionId, null)).toEqual(CONSENT_MISSING);

        const second = await seedInstitution(tx, { asksConsent: true });
        await seedPaidLomba(tx, second.institutionId, { status: "draft" });
        const freeWaveOnly = await seedPaidLomba(tx, second.institutionId, { feeAmount: 0 });
        await tx
          .insert(competitionCategoryFeeWaves)
          .values({ categoryId: freeWaveOnly.cabangId, position: 0, amount: 0, endsOn: null });
        await seedPaidLomba(tx, second.institutionId, {
          registrationEndAt: new Date(Date.now() - DAY_MS),
        });

        expect(await readinessFor(tx, second.institutionId, null)).toEqual(READY);
      });
    });

    it("never asks under a rule that does not ask", async () => {
      await inRollback(async (tx) => {
        const { institutionId } = await seedInstitution(tx, { asksConsent: false });
        const lomba = await seedPaidLomba(tx, institutionId);

        expect(await readinessFor(tx, institutionId, lomba.id)).toEqual(READY);
        expect(await readinessFor(tx, institutionId, null)).toEqual(READY);
      });
    });
  },
);
