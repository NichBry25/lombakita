// @vitest-environment node
//
// The fee rule consent read and the refusal it drives in createPayment, against a real Postgres.
// Every case runs inside a transaction that is always rolled back, and the transaction is passed as
// the db argument, so no service reads a row the case did not plant.

import { afterAll, describe, expect, it } from "vitest";
import { TransactionRollbackError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  competitionCategoryFeeWaves,
  competitionRegistrations,
  competitions,
  financeFeeDisclosureAcknowledgements,
  financeFeeRuleCancellations,
  financeFeeRuleConsents,
  financeFeeRules,
  financePayments,
  institutionPaymentInstructions,
  institutions,
  users,
} from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { isFeeRuleConsentHeld, listOpenPaidLombas } from "@/server/finance/fee-rule-consent";
import { listFeeRules, resolveFeeRule } from "@/server/finance/fee-rule-service";
import { PaymentError, createPayment } from "@/server/finance/payment-service";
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
const HOUR_MS = 60 * 60 * 1000;

const asDatabase = (tx: Tx): Database => tx as unknown as Database;

const seedUser = async (tx: Tx): Promise<string> => {
  const id = uniqueSuffix();
  const [user] = await tx
    .insert(users)
    .values({
      email: `fee_consent_${id}@example.test`,
      username: `fee_consent_${id}`,
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  return user!.id;
};

const seedInstitution = async (tx: Tx): Promise<string> => {
  const id = uniqueSuffix();
  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `fee-consent-inst-${id}`,
      displayName: `Fee Consent Fixture ${id}`,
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

  return institution!.id;
};

const seedRule = async (
  tx: Tx,
  institutionId: string,
  { asksConsent, basisPoints = 250, startsAt }: SeedRuleOptions,
): Promise<string> => {
  const [rule] = await tx
    .insert(financeFeeRules)
    .values({
      institutionId,
      currency: "IDR",
      basisPoints,
      flatAmount: 0,
      effectiveFrom: startsAt ?? new Date(Date.now() - DAY_MS),
      asksConsent,
    })
    .returning({ id: financeFeeRules.id });
  return rule!.id;
};

type SeedRuleOptions = { asksConsent: boolean; basisPoints?: number; startsAt?: Date };

type SeededLomba = { id: string; slug: string; title: string; cabangId: string };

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
      slug: `fee-consent-lomba-${id}`,
      title: `Lomba Persetujuan ${id}`,
      status: "published",
      mode: "individual",
      registrationEndAt: new Date(Date.now() + 30 * DAY_MS),
      feeAmount: 150_000,
      feeCurrency: "IDR",
      paymentWindowDays: 3,
      ...extra,
    })
    .returning({ id: competitions.id, slug: competitions.slug, title: competitions.title });
  const cabangId = await plantCabangFromCompetition(tx, competition!.id);
  return { ...competition!, cabangId };
};

const seedRegistration = async (tx: Tx, lomba: SeededLomba): Promise<string> => {
  const candidateId = await seedUser(tx);
  const [registration] = await tx
    .insert(competitionRegistrations)
    .values({
      competitionId: lomba.id,
      categoryId: lomba.cabangId,
      studentId: candidateId,
      registrationType: "individual",
    })
    .returning({ id: competitionRegistrations.id });
  return registration!.id;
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

const askAboutConsent = (
  tx: Tx,
  institutionId: string,
  lomba: SeededLomba,
  rule: { id: string; asksConsent: boolean },
) => isFeeRuleConsentHeld({ rule, institutionId, competitionId: lomba.id }, asDatabase(tx));

const priceManualPayment = (
  tx: Tx,
  institutionId: string,
  registrationId: string,
  payerUserId: string,
  grossAmount: number,
) => {
  const now = new Date();
  return createPayment(
    {
      payerUserId,
      receivingInstitutionId: institutionId,
      subject: { type: "competition_registration", competitionRegistrationId: registrationId },
      grossAmount,
      currency: "IDR",
      pricedAt: now,
      origin: "manual_transfer",
      dueAt: new Date(now.getTime() + 3 * DAY_MS),
    },
    asDatabase(tx),
  );
};

const paymentsOfRegistration = (tx: Tx, registrationId: string) =>
  tx
    .select({
      feeRuleId: financePayments.feeRuleId,
      feeBasisPoints: financePayments.feeBasisPoints,
    })
    .from(financePayments)
    .where(eq(financePayments.competitionRegistrationId, registrationId));

describe.skipIf(skipWithoutDatabase)("the fee rule consent read (real database)", () => {
  it("holds for a rule that does not ask", async () => {
    await inRollback(async (tx) => {
      const institutionId = await seedInstitution(tx);
      const lomba = await seedPaidLomba(tx, institutionId);
      const ruleId = await seedRule(tx, institutionId, { asksConsent: false });

      const held = await askAboutConsent(tx, institutionId, lomba, {
        id: ruleId,
        asksConsent: false,
      });

      expect(held).toBe(true);
    });
  });

  it("does not hold for an asking rule with no consent and no acknowledgement", async () => {
    await inRollback(async (tx) => {
      const institutionId = await seedInstitution(tx);
      const lomba = await seedPaidLomba(tx, institutionId);
      const ruleId = await seedRule(tx, institutionId, { asksConsent: true });

      const held = await askAboutConsent(tx, institutionId, lomba, {
        id: ruleId,
        asksConsent: true,
      });

      expect(held).toBe(false);
    });
  });

  it("holds with the institution's consent to that rule, and not with another's", async () => {
    await inRollback(async (tx) => {
      const institutionId = await seedInstitution(tx);
      const otherInstitutionId = await seedInstitution(tx);
      const userId = await seedUser(tx);
      const lomba = await seedPaidLomba(tx, institutionId);
      const rule = {
        id: await seedRule(tx, institutionId, { asksConsent: true }),
        asksConsent: true,
      };
      const otherRuleId = await seedRule(tx, institutionId, {
        asksConsent: true,
        basisPoints: 300,
        startsAt: new Date(Date.now() - 2 * DAY_MS),
      });

      await consentTo(tx, otherInstitutionId, rule.id, userId);
      expect(await askAboutConsent(tx, institutionId, lomba, rule)).toBe(false);

      await consentTo(tx, institutionId, otherRuleId, userId);
      expect(await askAboutConsent(tx, institutionId, lomba, rule)).toBe(false);

      await consentTo(tx, institutionId, rule.id, userId);
      expect(await askAboutConsent(tx, institutionId, lomba, rule)).toBe(true);
    });
  });

  it("holds with an acknowledgement of that competition naming that rule", async () => {
    await inRollback(async (tx) => {
      const institutionId = await seedInstitution(tx);
      const userId = await seedUser(tx);
      const acknowledgedLomba = await seedPaidLomba(tx, institutionId);
      const otherLomba = await seedPaidLomba(tx, institutionId);
      const rule = {
        id: await seedRule(tx, institutionId, { asksConsent: true }),
        asksConsent: true,
      };
      await acknowledge(tx, institutionId, acknowledgedLomba, rule.id, userId);

      expect(await askAboutConsent(tx, institutionId, acknowledgedLomba, rule)).toBe(true);
      expect(await askAboutConsent(tx, institutionId, otherLomba, rule)).toBe(false);
    });
  });

  it("lists only the open paid hosted lombas of the institution", async () => {
    await inRollback(async (tx) => {
      const institutionId = await seedInstitution(tx);
      const otherInstitutionId = await seedInstitution(tx);
      const open = await seedPaidLomba(tx, institutionId);
      await seedPaidLomba(tx, institutionId, { status: "draft" });
      await seedPaidLomba(tx, otherInstitutionId);
      await seedPaidLomba(tx, institutionId, { cancelledAt: new Date() });
      await seedPaidLomba(tx, institutionId, {
        registrationEndAt: new Date(Date.now() - DAY_MS),
      });

      const freeWaveOnly = await seedPaidLomba(tx, institutionId, { feeAmount: 0 });
      await tx
        .insert(competitionCategoryFeeWaves)
        .values({ categoryId: freeWaveOnly.cabangId, position: 0, amount: 0, endsOn: null });

      const [repost] = await tx
        .insert(competitions)
        .values({
          institutionId,
          slug: `fee-consent-repost-${uniqueSuffix()}`,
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
          registrationEndAt: new Date(Date.now() + 30 * DAY_MS),
          registrationEndHasTime: true,
          location: "online",
        })
        .returning({ id: competitions.id });
      const [repostCabang] = await tx
        .insert(competitionCategories)
        .values({
          competitionId: repost!.id,
          position: 0,
          title: "Cabang Repost",
          registrationEndAt: new Date(Date.now() + 30 * DAY_MS),
          registrationEndHasTime: true,
        })
        .returning({ id: competitionCategories.id });
      await tx
        .insert(competitionCategoryFeeWaves)
        .values({ categoryId: repostCabang!.id, position: 0, amount: 150_000, endsOn: null });

      const lombas = await listOpenPaidLombas(institutionId, new Date(), asDatabase(tx));

      expect(lombas).toEqual([{ id: open.id, slug: open.slug, title: open.title }]);
    });
  });

  it("createPayment refuses a priced payment under an asking rule with no consent and leaves no payment", async () => {
    await inRollback(async (tx) => {
      const institutionId = await seedInstitution(tx);
      await seedRule(tx, institutionId, { asksConsent: true });
      const lomba = await seedPaidLomba(tx, institutionId);
      const registrationId = await seedRegistration(tx, lomba);
      const payerUserId = await seedUser(tx);

      const refusal = priceManualPayment(tx, institutionId, registrationId, payerUserId, 150_000);

      await expect(refusal).rejects.toBeInstanceOf(PaymentError);
      await expect(refusal).rejects.toMatchObject({ code: "payment_fee_consent_missing" });
      expect(await paymentsOfRegistration(tx, registrationId)).toHaveLength(0);
    });
  });

  it("createPayment records the payment once the institution has consented, priced by that rule", async () => {
    await inRollback(async (tx) => {
      const institutionId = await seedInstitution(tx);
      const ruleId = await seedRule(tx, institutionId, { asksConsent: true });
      const lomba = await seedPaidLomba(tx, institutionId);
      const registrationId = await seedRegistration(tx, lomba);
      const payerUserId = await seedUser(tx);
      await consentTo(tx, institutionId, ruleId, payerUserId);

      await priceManualPayment(tx, institutionId, registrationId, payerUserId, 150_000);

      expect(await paymentsOfRegistration(tx, registrationId)).toEqual([
        { feeRuleId: ruleId, feeBasisPoints: 250 },
      ]);
    });
  });

  it("createPayment records a free payment under an asking rule with no consent", async () => {
    await inRollback(async (tx) => {
      const institutionId = await seedInstitution(tx);
      await seedRule(tx, institutionId, { asksConsent: true });
      const lomba = await seedPaidLomba(tx, institutionId);
      const registrationId = await seedRegistration(tx, lomba);
      const payerUserId = await seedUser(tx);

      await priceManualPayment(tx, institutionId, registrationId, payerUserId, 0);

      expect(await paymentsOfRegistration(tx, registrationId)).toHaveLength(1);
    });
  });

  it("a payment keeps the rule it was priced by after a newer rule takes over", async () => {
    await inRollback(async (tx) => {
      const institutionId = await seedInstitution(tx);
      const firstRuleId = await seedRule(tx, institutionId, { asksConsent: true });
      const lomba = await seedPaidLomba(tx, institutionId);
      const registrationId = await seedRegistration(tx, lomba);
      const payerUserId = await seedUser(tx);
      await consentTo(tx, institutionId, firstRuleId, payerUserId);
      await priceManualPayment(tx, institutionId, registrationId, payerUserId, 150_000);

      await seedRule(tx, institutionId, {
        asksConsent: false,
        basisPoints: 500,
        startsAt: new Date(Date.now() - HOUR_MS),
      });

      expect(await paymentsOfRegistration(tx, registrationId)).toEqual([
        { feeRuleId: firstRuleId, feeBasisPoints: 250 },
      ]);
    });
  });

  it("never resolves a cancelled rule", async () => {
    await inRollback(async (tx) => {
      const institutionId = await seedInstitution(tx);
      const userId = await seedUser(tx);
      const olderRuleId = await seedRule(tx, institutionId, {
        asksConsent: false,
        startsAt: new Date(Date.now() - 30 * DAY_MS),
      });
      const cancelledRuleId = await seedRule(tx, institutionId, {
        asksConsent: true,
        basisPoints: 500,
        startsAt: new Date(Date.now() - DAY_MS),
      });
      await tx
        .insert(financeFeeRuleCancellations)
        .values({ feeRuleId: cancelledRuleId, cancelledByUserId: userId });

      const rule = await resolveFeeRule(institutionId, new Date(), asDatabase(tx));

      expect(rule?.id).toBe(olderRuleId);
    });
  });

  it("lists a cancelled rule marked by its cancellation", async () => {
    await inRollback(async (tx) => {
      const institutionId = await seedInstitution(tx);
      const userId = await seedUser(tx);
      const olderRuleId = await seedRule(tx, institutionId, {
        asksConsent: false,
        startsAt: new Date(Date.now() - 30 * DAY_MS),
      });
      const cancelledRuleId = await seedRule(tx, institutionId, {
        asksConsent: true,
        basisPoints: 500,
        startsAt: new Date(Date.now() - DAY_MS),
      });
      const [cancellation] = await tx
        .insert(financeFeeRuleCancellations)
        .values({ feeRuleId: cancelledRuleId, cancelledByUserId: userId })
        .returning({ cancelledAt: financeFeeRuleCancellations.cancelledAt });

      const entries = await listFeeRules(asDatabase(tx));

      const cancelledEntry = entries.find((entry) => entry.id === cancelledRuleId);
      const olderEntry = entries.find((entry) => entry.id === olderRuleId);
      expect(cancelledEntry?.cancelledAt).toEqual(cancellation!.cancelledAt);
      expect(olderEntry?.cancelledAt).toBeNull();
    });
  });
});
