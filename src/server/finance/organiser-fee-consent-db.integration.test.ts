// @vitest-environment node
//
// What an organiser sees of a waiting fee rule and how an owner or staff member agrees to it,
// against a real Postgres. Every case runs inside a transaction that is always rolled back, and the
// transaction is passed as the db argument. Day n is T plus n days of 24 hours.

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
  financeFeeRuleConsents,
  financeFeeRules,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
  users,
  type InstitutionMembershipRole,
} from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { AccessError } from "@/server/auth/access-core";
import { cancelFeeRule } from "@/server/finance/fee-rule-cancel";
import {
  createFeeRule,
  FeeRuleError,
  type CreateFeeRuleInput,
} from "@/server/finance/fee-rule-service";
import {
  listFeeRuleConsentsOfInstitution,
  listUpcomingFeeRules,
  loadFeeConsentBanner,
  recordFeeRuleConsent,
} from "@/server/finance/organiser-fee-consent";
import { createPayment } from "@/server/finance/payment-service";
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

const seedUser = async (
  tx: Tx,
  role: "candidate" | "finance_ops" = "candidate",
): Promise<string> => {
  const id = uniqueSuffix();
  const [user] = await tx
    .insert(users)
    .values({
      email: `organiser_consent_${id}@example.test`,
      username: `organiser_consent_${id}`,
      role,
      candidateVerifiedAt: T,
    })
    .returning({ id: users.id });
  return user!.id;
};

const seedMember = async (
  tx: Tx,
  institutionId: string,
  membershipRole: InstitutionMembershipRole,
): Promise<string> => {
  const userId = await seedUser(tx);
  await tx
    .insert(institutionMemberships)
    .values({ institutionId, userId, membershipRole, status: "active" });
  return userId;
};

const seedInstitution = async (tx: Tx): Promise<string> => {
  const id = uniqueSuffix();
  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `organiser-consent-${id}`,
      displayName: "Komunitas Pena",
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
      slug: `organiser-consent-lomba-${id}`,
      title: `Lomba Persetujuan ${id}`,
      status: "published",
      mode: "individual",
      registrationEndAt: dayOf(60),
      feeAmount: 150_000,
      feeCurrency: "IDR",
      paymentWindowDays: 3,
      ...extra,
    })
    .returning({ id: competitions.id });
  const cabangId = await plantCabangFromCompetition(tx, competition!.id);
  return { id: competition!.id, cabangId };
};

const seedLombaWithOnlyAFreeWave = async (tx: Tx, institutionId: string): Promise<SeededLomba> => {
  const lomba = await seedPaidLomba(tx, institutionId, { feeAmount: 0 });
  await tx
    .insert(competitionCategoryFeeWaves)
    .values({ categoryId: lomba.cabangId, position: 0, amount: 0, endsOn: null });
  return lomba;
};

const seedRepostWithPaidWave = async (tx: Tx, institutionId: string): Promise<string> => {
  const [repost] = await tx
    .insert(competitions)
    .values({
      institutionId,
      slug: `organiser-consent-repost-${uniqueSuffix()}`,
      title: "Lomba Repost",
      status: "published",
      channel: "staff_repost",
      organizerDisplayName: "Penyelenggara Contoh",
      sourcePlatform: "instagram",
      sourceAccount: "@penyelenggara",
      sourceTakenOn: "2027-02-01",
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
  return repost!.id;
};

const seedRuleInForceThatDoesNotAsk = async (tx: Tx): Promise<string> => {
  const [rule] = await tx
    .insert(financeFeeRules)
    .values({
      institutionId: null,
      currency: "IDR",
      basisPoints: 0,
      flatAmount: 0,
      effectiveFrom: dayOf(-30),
      asksConsent: false,
    })
    .returning({ id: financeFeeRules.id });
  return rule!.id;
};

const askingRuleInput = (startsAt: Date): CreateFeeRuleInput => ({
  institutionId: null,
  currency: "IDR",
  basisPoints: 250,
  flatAmount: 0,
  minimumFeeAmount: null,
  maximumFeeAmount: null,
  effectiveFrom: startsAt,
  effectiveTo: null,
});

const saveGlobalRule = (tx: Tx, financeActorId: string, startsAt: Date, savedAt: Date) =>
  createFeeRule(financeActorId, askingRuleInput(startsAt), asDatabase(tx), savedAt);

type Fixture = {
  institutionId: string;
  lombaA: SeededLomba;
  lombaB: SeededLomba;
  ownerId: string;
  staffId: string;
  memberId: string;
  financeActorId: string;
  zeroRuleId: string;
  ruleG: Awaited<ReturnType<typeof saveGlobalRule>>;
};

const seedFixture = async (tx: Tx): Promise<Fixture> => {
  const institutionId = await seedInstitution(tx);
  const ownerId = await seedMember(tx, institutionId, "institution_owner");
  const staffId = await seedMember(tx, institutionId, "institution_staff");
  const memberId = await seedMember(tx, institutionId, "institution_member");
  const lombaA = await seedPaidLomba(tx, institutionId);
  const lombaB = await seedPaidLomba(tx, institutionId);
  const financeActorId = await seedUser(tx, "finance_ops");
  const zeroRuleId = await seedRuleInForceThatDoesNotAsk(tx);
  const ruleG = await saveGlobalRule(tx, financeActorId, dayOf(20), dayOf(0));
  return {
    institutionId,
    lombaA,
    lombaB,
    ownerId,
    staffId,
    memberId,
    financeActorId,
    zeroRuleId,
    ruleG,
  };
};

const consentRowsOf = (tx: Tx, institutionId: string) =>
  tx
    .select()
    .from(financeFeeRuleConsents)
    .where(eq(financeFeeRuleConsents.institutionId, institutionId));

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

const priceManualPaymentAt = async (
  tx: Tx,
  institutionId: string,
  lomba: SeededLomba,
  pricedAt: Date,
) => {
  const registrationId = await seedRegistration(tx, lomba);
  const payerUserId = await seedUser(tx);
  return createPayment(
    {
      payerUserId,
      receivingInstitutionId: institutionId,
      subject: { type: "competition_registration", competitionRegistrationId: registrationId },
      grossAmount: 150_000,
      currency: "IDR",
      pricedAt,
      origin: "manual_transfer",
      dueAt: new Date(pricedAt.getTime() + 3 * DAY_MS),
    },
    asDatabase(tx),
  );
};

const priceManualPaymentAtDay21 = (tx: Tx, institutionId: string, lomba: SeededLomba) =>
  priceManualPaymentAt(tx, institutionId, lomba, dayOf(21));

const MID_DAY_START = new Date("2027-03-11T08:00:00.000Z");

const saveMidDayInstitutionRule = (tx: Tx, financeActorId: string, institutionId: string) =>
  createFeeRule(
    financeActorId,
    { ...askingRuleInput(MID_DAY_START), institutionId, basisPoints: 500 },
    asDatabase(tx),
    dayOf(-10),
  );

describe.skipIf(skipWithoutDatabase)("the organiser's fee consent (real database)", () => {
  it("shows the coming change on an open paid lomba", async () => {
    await inRollback(async (tx) => {
      const { lombaA, ruleG } = await seedFixture(tx);

      const banner = await loadFeeConsentBanner(lombaA.id, dayOf(1), asDatabase(tx));

      expect(banner).toEqual({
        feeRuleId: ruleG.id,
        phase: "scheduled",
        startDateText: "21 Maret 2027 pukul 10.00 WIB",
        currentTermsText: "0%",
        newTermsText: "2,5%",
        institutionName: "Komunitas Pena",
      });
    });
  });

  it("prices a payment by the old rule at 14:59 WIB and by the new rule from 15:00 WIB of a mid-day start", async () => {
    await inRollback(async (tx) => {
      const { institutionId, lombaA, lombaB, ownerId, financeActorId, zeroRuleId } =
        await seedFixture(tx);
      const ruleH = await saveMidDayInstitutionRule(tx, financeActorId, institutionId);
      await tx.insert(financeFeeRuleConsents).values({
        institutionId,
        feeRuleId: ruleH.id,
        consentedByUserId: ownerId,
        consentedByRole: "institution_owner",
        feeBasisPoints: 500,
        feeFlatAmount: 0,
        minimumFeeAmount: null,
        maximumFeeAmount: null,
        currency: "IDR",
      });

      const beforeStart = await priceManualPaymentAt(
        tx,
        institutionId,
        lombaA,
        new Date("2027-03-11T07:59:00.000Z"),
      );
      const fromStart = await priceManualPaymentAt(tx, institutionId, lombaB, MID_DAY_START);

      expect(beforeStart).toMatchObject({ feeRuleId: zeroRuleId, feeBasisPoints: 0 });
      expect(fromStart).toMatchObject({ feeRuleId: ruleH.id, feeBasisPoints: 500 });
    });
  });

  it("pauses paid registration from 15:00 WIB of a mid-day start, not from 00:00 WIB", async () => {
    await inRollback(async (tx) => {
      const { institutionId, lombaA, lombaB, financeActorId, zeroRuleId } = await seedFixture(tx);
      const ruleH = await saveMidDayInstitutionRule(tx, financeActorId, institutionId);

      const atMidnightWib = await priceManualPaymentAt(
        tx,
        institutionId,
        lombaA,
        new Date("2027-03-10T17:00:00.000Z"),
      );
      const justBeforeStart = await priceManualPaymentAt(
        tx,
        institutionId,
        lombaA,
        new Date("2027-03-11T07:59:00.000Z"),
      );
      const atStart = priceManualPaymentAt(tx, institutionId, lombaB, MID_DAY_START);

      expect(atMidnightWib).toMatchObject({ feeRuleId: zeroRuleId });
      expect(justBeforeStart).toMatchObject({ feeRuleId: zeroRuleId });
      await expect(atStart).rejects.toMatchObject({ code: "payment_fee_consent_missing" });
      const bannerBefore = await loadFeeConsentBanner(
        lombaA.id,
        new Date("2027-03-11T07:59:00.000Z"),
        asDatabase(tx),
      );
      expect(bannerBefore).toMatchObject({
        phase: "scheduled",
        feeRuleId: ruleH.id,
        startDateText: "11 Maret 2027 pukul 15.00 WIB",
      });
      const bannerFromStart = await loadFeeConsentBanner(lombaA.id, MID_DAY_START, asDatabase(tx));
      expect(bannerFromStart).toMatchObject({ phase: "in_force", feeRuleId: ruleH.id });
    });
  });

  it("shows the pause once the rule is in force", async () => {
    await inRollback(async (tx) => {
      const { lombaA, ruleG } = await seedFixture(tx);

      const banner = await loadFeeConsentBanner(lombaA.id, dayOf(21), asDatabase(tx));

      expect(banner?.phase).toBe("in_force");
      expect(banner?.feeRuleId).toBe(ruleG.id);
    });
  });

  it("shows nothing on lombas the new rule cannot bill", async () => {
    await inRollback(async (tx) => {
      const { institutionId } = await seedFixture(tx);
      const draft = await seedPaidLomba(tx, institutionId, { status: "draft" });
      const freeWaveOnly = await seedLombaWithOnlyAFreeWave(tx, institutionId);
      const closesBeforeStart = await seedPaidLomba(tx, institutionId, {
        registrationEndAt: dayOf(19),
      });
      const repostId = await seedRepostWithPaidWave(tx, institutionId);

      for (const competitionId of [draft.id, freeWaveOnly.id, closesBeforeStart.id, repostId]) {
        expect(await loadFeeConsentBanner(competitionId, dayOf(1), asDatabase(tx))).toBeNull();
      }
    });
  });

  it("shows nothing on a lomba whose acknowledgement names the rule in force", async () => {
    await inRollback(async (tx) => {
      const { institutionId, lombaA, ownerId, ruleG } = await seedFixture(tx);
      const lombaC = await seedPaidLomba(tx, institutionId);
      await tx.insert(financeFeeDisclosureAcknowledgements).values({
        competitionId: lombaC.id,
        categoryId: lombaC.cabangId,
        institutionId,
        acknowledgedByUserId: ownerId,
        acknowledgedByRole: "institution_owner",
        feeRuleId: ruleG.id,
        feeBasisPoints: 250,
        feeFlatAmount: 0,
        feeAmount: 150_000,
        feeCurrency: "IDR",
      });

      expect(await loadFeeConsentBanner(lombaC.id, dayOf(21), asDatabase(tx))).toBeNull();
      expect((await loadFeeConsentBanner(lombaA.id, dayOf(21), asDatabase(tx)))?.phase).toBe(
        "in_force",
      );
    });
  });

  it("names the rule that will be in force, not one it replaces", async () => {
    await inRollback(async (tx) => {
      const { institutionId, lombaA, financeActorId, ruleG } = await seedFixture(tx);
      const ruleG2 = await saveGlobalRule(tx, financeActorId, ruleG.effectiveFrom, dayOf(1));
      // now() is one instant inside the test transaction, so the tiebreak would otherwise fall to
      // the random id.
      await tx
        .update(financeFeeRules)
        .set({ createdAt: new Date(ruleG.createdAt.getTime() + 1000) })
        .where(eq(financeFeeRules.id, ruleG2.id));

      const banner = await loadFeeConsentBanner(lombaA.id, dayOf(2), asDatabase(tx));
      const upcoming = await listUpcomingFeeRules(institutionId, dayOf(2), asDatabase(tx));

      expect(banner?.feeRuleId).toBe(ruleG2.id);
      expect(upcoming.map((rule) => rule.id)).toEqual([ruleG2.id]);
    });
  });

  it("shows nothing for a cancelled rule", async () => {
    await inRollback(async (tx) => {
      const { lombaA, financeActorId, ruleG } = await seedFixture(tx);

      await cancelFeeRule(financeActorId, ruleG.id, asDatabase(tx), dayOf(2));

      expect(await loadFeeConsentBanner(lombaA.id, dayOf(3), asDatabase(tx))).toBeNull();
    });
  });

  it("an owner consents for every lomba of the institution", async () => {
    await inRollback(async (tx) => {
      const { institutionId, lombaA, lombaB, ownerId, ruleG } = await seedFixture(tx);

      const outcome = await recordFeeRuleConsent(
        ownerId,
        lombaA.id,
        ruleG.id,
        null,
        asDatabase(tx),
        dayOf(1),
      );

      expect(outcome).toBe("consented");
      const rows = await consentRowsOf(tx, institutionId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        institutionId,
        feeRuleId: ruleG.id,
        consentedByUserId: ownerId,
        consentedByRole: "institution_owner",
        feeBasisPoints: 250,
        feeFlatAmount: 0,
        minimumFeeAmount: null,
        maximumFeeAmount: null,
        currency: "IDR",
      });
      expect(await loadFeeConsentBanner(lombaA.id, dayOf(1), asDatabase(tx))).toBeNull();
      expect(await loadFeeConsentBanner(lombaB.id, dayOf(1), asDatabase(tx))).toBeNull();
    });
  });

  it("a consent from the banner stores its language", async () => {
    await inRollback(async (tx) => {
      const { institutionId, lombaA, ownerId, ruleG } = await seedFixture(tx);
      const otherInstitutionId = await seedInstitution(tx);
      const otherOwnerId = await seedMember(tx, otherInstitutionId, "institution_owner");
      const otherLomba = await seedPaidLomba(tx, otherInstitutionId);

      await recordFeeRuleConsent(ownerId, lombaA.id, ruleG.id, "en", asDatabase(tx), dayOf(1));
      await recordFeeRuleConsent(
        otherOwnerId,
        otherLomba.id,
        ruleG.id,
        null,
        asDatabase(tx),
        dayOf(1),
      );

      const named = await consentRowsOf(tx, institutionId);
      const unnamed = await consentRowsOf(tx, otherInstitutionId);
      expect(named.map((row) => row.consentedLanguage)).toEqual(["en"]);
      expect(unnamed.map((row) => row.consentedLanguage)).toEqual([null]);
    });
  });

  it("a staff member consents with the staff role", async () => {
    await inRollback(async (tx) => {
      const { institutionId, lombaA, staffId, ruleG } = await seedFixture(tx);

      const outcome = await recordFeeRuleConsent(
        staffId,
        lombaA.id,
        ruleG.id,
        null,
        asDatabase(tx),
        dayOf(1),
      );

      expect(outcome).toBe("consented");
      const rows = await consentRowsOf(tx, institutionId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        consentedByUserId: staffId,
        consentedByRole: "institution_staff",
      });
    });
  });

  it("a second press answers already consented and writes nothing", async () => {
    await inRollback(async (tx) => {
      const { institutionId, lombaA, lombaB, ownerId, staffId, ruleG } = await seedFixture(tx);
      await recordFeeRuleConsent(ownerId, lombaA.id, ruleG.id, null, asDatabase(tx), dayOf(1));

      const secondOutcome = await recordFeeRuleConsent(
        staffId,
        lombaB.id,
        ruleG.id,
        null,
        asDatabase(tx),
        dayOf(1),
      );

      expect(secondOutcome).toBe("already_consented");
      expect(await consentRowsOf(tx, institutionId)).toHaveLength(1);
    });
  });

  it("refuses an institution_member and an account of another institution, and writes nothing", async () => {
    await inRollback(async (tx) => {
      const { institutionId, lombaA, memberId, ruleG } = await seedFixture(tx);
      const otherInstitutionId = await seedInstitution(tx);
      const strangerId = await seedMember(tx, otherInstitutionId, "institution_owner");

      for (const refusedUserId of [memberId, strangerId]) {
        const refusal = recordFeeRuleConsent(
          refusedUserId,
          lombaA.id,
          ruleG.id,
          null,
          asDatabase(tx),
          dayOf(1),
        );

        await expect(refusal).rejects.toBeInstanceOf(AccessError);
        await expect(refusal).rejects.toMatchObject({ status: 403 });
      }
      expect(await consentRowsOf(tx, institutionId)).toHaveLength(0);
    });
  });

  it("refuses a rule other than the one waiting, and writes nothing", async () => {
    await inRollback(async (tx) => {
      const { institutionId, lombaA, ownerId, financeActorId, zeroRuleId, ruleG } =
        await seedFixture(tx);

      const refusalOfTheRuleInForce = recordFeeRuleConsent(
        ownerId,
        lombaA.id,
        zeroRuleId,
        null,
        asDatabase(tx),
        dayOf(1),
      );

      await expect(refusalOfTheRuleInForce).rejects.toBeInstanceOf(FeeRuleError);
      await expect(refusalOfTheRuleInForce).rejects.toMatchObject({
        code: "fee_rule_consent_stale",
        status: 409,
      });
      expect(await consentRowsOf(tx, institutionId)).toHaveLength(0);

      await cancelFeeRule(financeActorId, ruleG.id, asDatabase(tx), dayOf(2));
      const refusalWithNoAskingRule = recordFeeRuleConsent(
        ownerId,
        lombaA.id,
        ruleG.id,
        null,
        asDatabase(tx),
        dayOf(3),
      );

      await expect(refusalWithNoAskingRule).rejects.toMatchObject({
        code: "fee_rule_consent_stale",
        status: 409,
      });
      expect(await consentRowsOf(tx, institutionId)).toHaveLength(0);
    });
  });

  it("the consent lifts the pause for the next paid registration", async () => {
    await inRollback(async (tx) => {
      const { institutionId, lombaA, lombaB, staffId, ruleG } = await seedFixture(tx);

      const refusal = priceManualPaymentAtDay21(tx, institutionId, lombaA);

      await expect(refusal).rejects.toMatchObject({ code: "payment_fee_consent_missing" });

      const outcome = await recordFeeRuleConsent(
        staffId,
        lombaA.id,
        ruleG.id,
        null,
        asDatabase(tx),
        dayOf(21),
      );
      expect(outcome).toBe("consented");

      const payment = await priceManualPaymentAtDay21(tx, institutionId, lombaB);
      expect(payment).toMatchObject({ feeRuleId: ruleG.id });
    });
  });

  it("lists the institution's consents with the rule's start", async () => {
    await inRollback(async (tx) => {
      const { institutionId, lombaA, ownerId, ruleG } = await seedFixture(tx);
      await recordFeeRuleConsent(ownerId, lombaA.id, ruleG.id, null, asDatabase(tx), dayOf(1));

      const consents = await listFeeRuleConsentsOfInstitution(institutionId, asDatabase(tx));

      expect(consents).toHaveLength(1);
      expect(consents[0]).toMatchObject({
        feeRuleId: ruleG.id,
        feeBasisPoints: 250,
        effectiveFrom: ruleG.effectiveFrom,
      });
    });
  });

  it("lists the next rule that applies for the publish disclosure", async () => {
    await inRollback(async (tx) => {
      const { institutionId, financeActorId, ruleG } = await seedFixture(tx);

      const beforeReplacement = await listUpcomingFeeRules(institutionId, dayOf(1), asDatabase(tx));
      expect(beforeReplacement.map((rule) => rule.id)).toEqual([ruleG.id]);

      const ruleG2 = await saveGlobalRule(tx, financeActorId, ruleG.effectiveFrom, dayOf(1));
      await tx
        .update(financeFeeRules)
        .set({ createdAt: new Date(ruleG.createdAt.getTime() + 1000) })
        .where(eq(financeFeeRules.id, ruleG2.id));

      const afterReplacement = await listUpcomingFeeRules(institutionId, dayOf(2), asDatabase(tx));
      expect(afterReplacement.map((rule) => rule.id)).toEqual([ruleG2.id]);
    });
  });
});
