// @vitest-environment node

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/server/db/schema";
import {
  competitionCategoryFeeWaves,
  competitionRegistrations,
  competitions,
  financeFeeRuleCancellations,
  financeFeeRuleConsents,
  financeFeeRules,
  financePayments,
  institutionPaymentInstructions,
  institutions,
  users,
} from "@/server/db/schema";
import { resolveChargingReadinessBySlug } from "@/server/finance/charging-readiness";
import { resolveFeeRule } from "@/server/finance/fee-rule-service";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";
import type { Database } from "@/server/db/client";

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

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  testRunStarted: false,
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return {
    ...actual,
    getDb: () => {
      if (routeState.transaction) return routeState.transaction;
      if (!routeState.testRunStarted) return actual.getDb();
      throw new Error("the registration route read the database outside a test");
    },
  };
});

vi.mock("@/server/auth/session", () => ({
  requireSessionRole: async () => {
    if (!routeState.actorUserId)
      throw new Error("the registration route ran with no session staged");
    return { user: { id: routeState.actorUserId, role: "candidate" } };
  },
}));

import { POST } from "@/app/api/v1/competitions/[competitionId]/registrations/route";

beforeAll(() => {
  routeState.testRunStarted = true;
});

let seq = 0;
const uniqueSuffix = (): string => `${Date.now()}-${seq++}`;

const DAY_MS = 24 * 60 * 60 * 1000;

const seedPaidCompetition = async (
  tx: Tx,
  { withFeeRule, asksConsent = false }: { withFeeRule: boolean; asksConsent?: boolean },
): Promise<{
  candidateUserId: string;
  competitionId: string;
  cabangId: string;
  institutionId: string;
  institutionSlug: string;
  feeRuleId: string | null;
}> => {
  const id = uniqueSuffix();
  const now = Date.now();

  const [candidate] = await tx
    .insert(users)
    .values({
      email: `pay_refusal_${id}@example.test`,
      username: `pay_refusal_${id}`,
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: users.id });

  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `pay-refusal-inst-${id}`,
      displayName: `Pay Refusal Fixture ${id}`,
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

  let feeRuleId: string | null = null;
  if (withFeeRule) {
    const [feeRule] = await tx
      .insert(financeFeeRules)
      .values({
        institutionId: institution!.id,
        currency: "IDR",
        basisPoints: 250,
        flatAmount: 0,
        effectiveFrom: new Date(now - 30 * DAY_MS),
        asksConsent,
      })
      .returning({ id: financeFeeRules.id });
    feeRuleId = feeRule!.id;
  }

  const [competition] = await tx
    .insert(competitions)
    .values({
      institutionId: institution!.id,
      slug: `pay-refusal-comp-${id}`,
      title: `Pay Refusal ${id}`,
      status: "published",
      mode: "individual",
      registrationEndAt: new Date(now + 30 * DAY_MS),
      feeAmount: 150_000,
      feeCurrency: "IDR",
      paymentWindowDays: 3,
    })
    .returning({ id: competitions.id });
  const cabangId = await plantCabangFromCompetition(tx, competition!.id);

  return {
    candidateUserId: candidate!.id,
    competitionId: competition!.id,
    cabangId,
    institutionId: institution!.id,
    institutionSlug: `pay-refusal-inst-${id}`,
    feeRuleId,
  };
};

const consentToRule = async (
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

const registerViaRoute = async (
  tx: Tx,
  candidateUserId: string,
  competitionId: string,
): Promise<{ status: number; body: Record<string, unknown> }> => {
  routeState.transaction = tx as unknown as Database;
  routeState.actorUserId = candidateUserId;

  const response = await POST(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/registrations`, {
      method: "POST",
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  const body = (await response.json()) as Record<string, unknown>;
  return { status: response.status, body };
};

const registrationsFor = async (tx: Tx, candidateUserId: string) =>
  tx
    .select({ id: competitionRegistrations.id })
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.studentId, candidateUserId));

const paymentsPaidBy = async (tx: Tx, payerUserId: string) =>
  tx
    .select({ id: financePayments.id })
    .from(financePayments)
    .where(eq(financePayments.payerUserId, payerUserId));

const feeRuleIdsOfPaymentsPaidBy = async (tx: Tx, payerUserId: string): Promise<string[]> => {
  const rows = await tx
    .select({ feeRuleId: financePayments.feeRuleId })
    .from(financePayments)
    .where(eq(financePayments.payerUserId, payerUserId));
  return rows.map((row) => row.feeRuleId);
};

// An id no institution has, so only a platform-wide rule can answer.
const platformWideFeeRuleInForce = (tx: Tx) =>
  resolveFeeRule(randomUUID(), new Date(), tx as unknown as Database);

describe.skipIf(skipWithoutDatabase)(
  "registering for a priced competition through the route, against a real database",
  () => {
    beforeEach(() => {
      routeState.transaction = null;
      routeState.actorUserId = null;
    });

    it("answers 409 and registers nobody when no fee rule is in force", async () => {
      await inRollback(async (tx) => {
        expect(
          await platformWideFeeRuleInForce(tx),
          "the test database holds a platform-wide fee rule in force, so no fee rule in force cannot be staged",
        ).toBeNull();
        const { candidateUserId, competitionId } = await seedPaidCompetition(tx, {
          withFeeRule: false,
        });

        const { status, body } = await registerViaRoute(tx, candidateUserId, competitionId);

        expect(status).toBe(409);
        expect(body).toEqual({
          error: {
            code: "registration_payment_unavailable",
            message: "Lomba ini belum dapat menerima pembayaran. Hubungi penyelenggara.",
          },
        });
        expect(await registrationsFor(tx, candidateUserId)).toHaveLength(0);
        expect(await paymentsPaidBy(tx, candidateUserId)).toHaveLength(0);
      });
    });

    it("registers once a fee rule is in force", async () => {
      await inRollback(async (tx) => {
        const { candidateUserId, competitionId } = await seedPaidCompetition(tx, {
          withFeeRule: true,
        });

        const { status } = await registerViaRoute(tx, candidateUserId, competitionId);

        expect(status).toBe(201);
        expect(await registrationsFor(tx, candidateUserId)).toHaveLength(1);
        expect(await paymentsPaidBy(tx, candidateUserId)).toHaveLength(1);
      });
    });

    it("answers 409 and registers nobody under an asking rule nobody has consented to", async () => {
      await inRollback(async (tx) => {
        const { candidateUserId, competitionId } = await seedPaidCompetition(tx, {
          withFeeRule: true,
          asksConsent: true,
        });

        const { status, body } = await registerViaRoute(tx, candidateUserId, competitionId);

        expect(status).toBe(409);
        expect(body).toEqual({
          error: {
            code: "registration_payment_unavailable",
            message: "Lomba ini belum dapat menerima pembayaran. Hubungi penyelenggara.",
          },
        });
        expect(await registrationsFor(tx, candidateUserId)).toHaveLength(0);
        expect(await paymentsPaidBy(tx, candidateUserId)).toHaveLength(0);
      });
    });

    it("registers once an owner has consented to the rule", async () => {
      await inRollback(async (tx) => {
        const { candidateUserId, competitionId, institutionId, feeRuleId } =
          await seedPaidCompetition(tx, { withFeeRule: true, asksConsent: true });
        await consentToRule(tx, institutionId, feeRuleId!, candidateUserId);

        const { status } = await registerViaRoute(tx, candidateUserId, competitionId);

        expect(status).toBe(201);
        expect(await registrationsFor(tx, candidateUserId)).toHaveLength(1);
        expect(await paymentsPaidBy(tx, candidateUserId)).toHaveLength(1);
        expect(await feeRuleIdsOfPaymentsPaidBy(tx, candidateUserId)).toEqual([feeRuleId]);
      });
    });

    it("says the same as the route, before and after the consent", async () => {
      await inRollback(async (tx) => {
        const { candidateUserId, competitionId, institutionId, institutionSlug, feeRuleId } =
          await seedPaidCompetition(tx, { withFeeRule: true, asksConsent: true });

        const readinessBefore = await resolveChargingReadinessBySlug(
          institutionSlug,
          new Date(),
          tx as unknown as Database,
          competitionId,
        );
        const before = await registerViaRoute(tx, candidateUserId, competitionId);

        expect(readinessBefore.ready).toBe(false);
        expect(before.status).toBe(409);

        await consentToRule(tx, institutionId, feeRuleId!, candidateUserId);

        const readinessAfter = await resolveChargingReadinessBySlug(
          institutionSlug,
          new Date(),
          tx as unknown as Database,
          competitionId,
        );
        const after = await registerViaRoute(tx, candidateUserId, competitionId);

        expect(readinessAfter.ready).toBe(true);
        expect(after.status).toBe(201);
      });
    });

    it("registers in a free first wave without asking", async () => {
      await inRollback(async (tx) => {
        const { candidateUserId, competitionId, cabangId } = await seedPaidCompetition(tx, {
          withFeeRule: true,
          asksConsent: true,
        });
        const wibDateInSevenDays = new Date(Date.now() + 7 * DAY_MS + 7 * 60 * 60 * 1000)
          .toISOString()
          .slice(0, 10);
        await tx
          .update(competitionCategoryFeeWaves)
          .set({ amount: 0, endsOn: wibDateInSevenDays })
          .where(
            and(
              eq(competitionCategoryFeeWaves.categoryId, cabangId),
              eq(competitionCategoryFeeWaves.position, 0),
            ),
          );
        await tx
          .insert(competitionCategoryFeeWaves)
          .values({ categoryId: cabangId, position: 1, amount: 150_000, endsOn: null });

        const { status } = await registerViaRoute(tx, candidateUserId, competitionId);

        expect(status).toBe(201);
        expect(await registrationsFor(tx, candidateUserId)).toHaveLength(1);
        expect(await paymentsPaidBy(tx, candidateUserId)).toHaveLength(0);
      });
    });

    it("is priced by the older rule while the newer one is cancelled", async () => {
      await inRollback(async (tx) => {
        const { candidateUserId, competitionId, institutionId, feeRuleId } =
          await seedPaidCompetition(tx, { withFeeRule: true });
        const [newerRule] = await tx
          .insert(financeFeeRules)
          .values({
            institutionId,
            currency: "IDR",
            basisPoints: 500,
            flatAmount: 0,
            effectiveFrom: new Date(Date.now() - DAY_MS),
            asksConsent: true,
          })
          .returning({ id: financeFeeRules.id });
        await tx
          .insert(financeFeeRuleCancellations)
          .values({ feeRuleId: newerRule!.id, cancelledByUserId: candidateUserId });

        const { status } = await registerViaRoute(tx, candidateUserId, competitionId);

        expect(status).toBe(201);
        expect(await feeRuleIdsOfPaymentsPaidBy(tx, candidateUserId)).toEqual([feeRuleId]);
      });
    });
  },
);
