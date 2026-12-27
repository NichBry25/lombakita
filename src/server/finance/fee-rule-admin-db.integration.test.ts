// @vitest-environment node
//
// The fee-rule admin write path, against a real Postgres.
//
// What a mocked database cannot reach here: `platform_ops_audit_logs_target_present_chk`. A GLOBAL
// fee rule names no institution, so the audit row it writes has a NULL target_institution_id, and
// whether that row is accepted depends on a CHECK constraint the unit suite does not evaluate. A
// mocked `tx.insert` accepts any object, so a fee-rule surface that silently failed to audit, or
// that wrote an audit row the database refuses, would look identical to a correct one.
//
// Every test runs inside a transaction that is ALWAYS rolled back. Skipped when no DATABASE_URL is
// reachable, so a developer without a local Postgres is not blocked.

import { afterAll, describe, expect, it } from "vitest";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { TransactionRollbackError, and, eq } from "drizzle-orm";
import postgres from "postgres";
import {
  financeFeeRules,
  institutionMemberships,
  institutions,
  platformOpsAuditLogs,
  users,
} from "@/server/db/schema";
import {
  createFeeRule,
  listFeeRules,
  requireFeeRuleInForce,
} from "@/server/finance/fee-rule-service";
import type { Database } from "@/server/db/client";

const DATABASE_URL = TEST_DATABASE_URL;
const EFFECTIVE_FROM = new Date("2026-09-01T00:00:00.000Z");
const SAVED_AT = new Date("2026-08-01T00:00:00.000Z");

const client = DATABASE_URL ? postgres(DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client) : null;

afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<PostgresJsDatabase["transaction"]>[0]>[0];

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
const uniqueSuffix = (): string => `${Date.now()}_${seq++}`;

const seedOperator = async (
  tx: Tx,
  role: "platform_ops" | "finance_ops" = "finance_ops",
): Promise<string> => {
  const suffix = uniqueSuffix();
  const [operator] = await tx
    .insert(users)
    .values({
      email: `ops_${suffix}@example.test`,
      username: `ops_${suffix}`,
      role,
      // users_one_verified_role_chk requires at least one verified role.
      candidateVerifiedAt: EFFECTIVE_FROM,
    })
    .returning({ id: users.id });

  if (!operator) throw new Error("operator seed failed");
  return operator.id;
};

const seedInstitution = async (tx: Tx): Promise<string> => {
  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `fee-rule-inst-${uniqueSuffix()}`,
      displayName: "Fee Rule Fixture",
      institutionType: "personal",
    })
    .returning({ id: institutions.id });

  if (!institution) throw new Error("institution seed failed");
  return institution.id;
};

const countFeeRules = async (tx: Tx): Promise<number> =>
  (await tx.select({ id: financeFeeRules.id }).from(financeFeeRules)).length;

const baseInput = {
  institutionId: null as string | null,
  currency: "IDR",
  basisPoints: 250,
  flatAmount: 0,
  minimumFeeAmount: null,
  maximumFeeAmount: null,
  effectiveFrom: EFFECTIVE_FROM,
  effectiveTo: null,
};

describe.skipIf(skipWithoutDatabase)("fee-rule admin writes (real database)", () => {
  it("records a GLOBAL rule and an audit row the target_present CHECK accepts", async () => {
    // The constraint this file exists for. A global rule has no institution, so the audit row's
    // target_institution_id is NULL and only target_user_id carries it.
    await inRollback(async (tx) => {
      const actorUserId = await seedOperator(tx);

      const rule = await createFeeRule(actorUserId, baseInput, tx as unknown as Database, SAVED_AT);

      expect(rule.institutionId).toBeNull();

      const audits = await tx
        .select()
        .from(platformOpsAuditLogs)
        .where(
          and(
            eq(platformOpsAuditLogs.actorUserId, actorUserId),
            eq(platformOpsAuditLogs.eventType, "finance_fee_rule_created"),
          ),
        );

      expect(audits).toHaveLength(1);
      expect(audits[0]?.targetUserId).toBe(actorUserId);
      expect(audits[0]?.targetInstitutionId).toBeNull();
      expect((audits[0]?.metadata as { feeRuleId?: string })?.feeRuleId).toBe(rule.id);
      expect((audits[0]?.metadata as { scope?: string })?.scope).toBe("global");
    });
  });

  it("records an institution-scoped rule with the institution on the audit row", async () => {
    await inRollback(async (tx) => {
      const actorUserId = await seedOperator(tx);
      const institutionId = await seedInstitution(tx);

      const rule = await createFeeRule(
        actorUserId,
        { ...baseInput, institutionId },
        tx as unknown as Database,
        SAVED_AT,
      );

      expect(rule.institutionId).toBe(institutionId);

      const [audit] = await tx
        .select()
        .from(platformOpsAuditLogs)
        .where(eq(platformOpsAuditLogs.actorUserId, actorUserId));

      expect(audit?.targetInstitutionId).toBe(institutionId);
      expect((audit?.metadata as { scope?: string })?.scope).toBe("institution");
    });
  });

  it("records a new rule that asks for consent", async () => {
    await inRollback(async (tx) => {
      const actorUserId = await seedOperator(tx);
      const institutionId = await seedInstitution(tx);

      const created = await createFeeRule(
        actorUserId,
        { ...baseInput, institutionId },
        tx as unknown as Database,
        SAVED_AT,
      );

      const [stored] = await tx
        .select({ asksConsent: financeFeeRules.asksConsent })
        .from(financeFeeRules)
        .where(eq(financeFeeRules.id, created.id));

      expect(stored?.asksConsent).toBe(true);
    });
  });

  it("REFUSES a rule whose clamp resolves to the full gross, writing neither rule nor audit", async () => {
    await inRollback(async (tx) => {
      const actorUserId = await seedOperator(tx);
      const rulesBefore = await countFeeRules(tx);

      await expect(
        createFeeRule(
          actorUserId,
          { ...baseInput, basisPoints: 10_000 },
          tx as unknown as Database,
          SAVED_AT,
        ),
      ).rejects.toThrow(/entire payment/i);

      // The refusal must precede both writes. An audit row for a rule that was never stored would
      // describe pricing that does not exist.
      //
      // Counted relative to what was already there rather than asserting the table is empty: this
      // suite must not depend on a clean database to be meaningful.
      const rulesAfter = await countFeeRules(tx);
      const audits = await tx
        .select()
        .from(platformOpsAuditLogs)
        .where(eq(platformOpsAuditLogs.actorUserId, actorUserId));

      expect(rulesAfter).toBe(rulesBefore);
      expect(audits).toHaveLength(0);
    });
  });

  it("refuses an unknown institution rather than recording an unattributable rule", async () => {
    await inRollback(async (tx) => {
      const actorUserId = await seedOperator(tx);
      const rulesBefore = await countFeeRules(tx);

      await expect(
        createFeeRule(
          actorUserId,
          { ...baseInput, institutionId: "no-such-institution" },
          tx as unknown as Database,
          SAVED_AT,
        ),
      ).rejects.toThrow(/not found/i);

      expect(await countFeeRules(tx)).toBe(rulesBefore);
    });
  });

  it("refuses an end date at or before the start date", async () => {
    await inRollback(async (tx) => {
      const actorUserId = await seedOperator(tx);

      await expect(
        createFeeRule(
          actorUserId,
          { ...baseInput, effectiveTo: EFFECTIVE_FROM },
          tx as unknown as Database,
          SAVED_AT,
        ),
      ).rejects.toThrow(/no end date/i);
    });
  });

  describe("the start and the end of a new rule", () => {
    const SAVE_MOMENT = new Date("2026-12-20T08:00:00.000Z");
    const FIRST_ALLOWED_START = new Date("2027-01-03T08:00:00.000Z");

    const countAuditRowsOf = async (tx: Tx, actorUserId: string): Promise<number> =>
      (
        await tx
          .select({ id: platformOpsAuditLogs.id })
          .from(platformOpsAuditLogs)
          .where(eq(platformOpsAuditLogs.actorUserId, actorUserId))
      ).length;

    it("refuses a start one minute short of 14 times 24 hours and writes neither rule nor audit", async () => {
      await inRollback(async (tx) => {
        const actorUserId = await seedOperator(tx);
        const rulesBefore = await countFeeRules(tx);
        const auditsBefore = await countAuditRowsOf(tx, actorUserId);

        await expect(
          createFeeRule(
            actorUserId,
            { ...baseInput, effectiveFrom: new Date("2027-01-03T07:59:00.000Z") },
            tx as unknown as Database,
            SAVE_MOMENT,
          ),
        ).rejects.toMatchObject({
          code: "fee_rule_start_too_early",
          status: 422,
          details: { earliestStart: "2027-01-03T08:00:00.000Z" },
          message:
            "Aturan biaya baru berlaku paling cepat 14 hari setelah disimpan, agar penyelenggara sempat menyetujui. Paling cepat sekarang 3 Januari 2027 pukul 15.00 WIB.",
        });

        expect(await countFeeRules(tx)).toBe(rulesBefore);
        expect(await countAuditRowsOf(tx, actorUserId)).toBe(auditsBefore);
      });
    });

    it("records a rule that starts exactly 14 times 24 hours after the save, created at the save instant", async () => {
      await inRollback(async (tx) => {
        const actorUserId = await seedOperator(tx);

        const rule = await createFeeRule(
          actorUserId,
          { ...baseInput, effectiveFrom: FIRST_ALLOWED_START },
          tx as unknown as Database,
          SAVE_MOMENT,
        );

        expect(rule.effectiveFrom).toEqual(FIRST_ALLOWED_START);
        const [stored] = await tx
          .select({ createdAt: financeFeeRules.createdAt })
          .from(financeFeeRules)
          .where(eq(financeFeeRules.id, rule.id));
        expect(stored?.createdAt).toEqual(SAVE_MOMENT);
      });
    });

    it("refuses the minute a save at 30 seconds past cannot reach, and takes the next one", async () => {
      await inRollback(async (tx) => {
        const actorUserId = await seedOperator(tx);
        const thirtySecondsPast = new Date("2026-12-20T08:00:30.000Z");

        await expect(
          createFeeRule(
            actorUserId,
            { ...baseInput, effectiveFrom: FIRST_ALLOWED_START },
            tx as unknown as Database,
            thirtySecondsPast,
          ),
        ).rejects.toMatchObject({
          code: "fee_rule_start_too_early",
          message: expect.stringMatching(
            /Paling cepat sekarang 3 Januari 2027 pukul 15\.01 WIB\.$/,
          ),
          details: { earliestStart: "2027-01-03T08:01:00.000Z" },
        });

        const nextMinute = new Date("2027-01-03T08:01:00.000Z");
        const rule = await createFeeRule(
          actorUserId,
          { ...baseInput, effectiveFrom: nextMinute },
          tx as unknown as Database,
          thirtySecondsPast,
        );
        expect(rule.effectiveFrom).toEqual(nextMinute);
      });
    });

    it("refuses an end date and writes neither rule nor audit", async () => {
      await inRollback(async (tx) => {
        const actorUserId = await seedOperator(tx);
        const rulesBefore = await countFeeRules(tx);
        const auditsBefore = await countAuditRowsOf(tx, actorUserId);
        const endsLater = new Date(FIRST_ALLOWED_START.getTime() + 30 * 24 * 60 * 60 * 1000);

        await expect(
          createFeeRule(
            actorUserId,
            { ...baseInput, effectiveFrom: FIRST_ALLOWED_START, effectiveTo: endsLater },
            tx as unknown as Database,
            SAVE_MOMENT,
          ),
        ).rejects.toMatchObject({ code: "fee_rule_effective_window_invalid" });

        expect(await countFeeRules(tx)).toBe(rulesBefore);
        expect(await countAuditRowsOf(tx, actorUserId)).toBe(auditsBefore);
      });
    });
  });

  it("REFUSES to resolve a rate when no rule is in force", async () => {
    await inRollback(async (tx) => {
      const institutionId = await seedInstitution(tx);

      // The fail-closed path against a real, genuinely empty table rather than a mocked empty
      // result. This is the state a fresh environment is in before anyone configures pricing.
      await expect(
        requireFeeRuleInForce(
          institutionId,
          new Date("2026-09-02T00:00:00.000Z"),
          tx as unknown as Database,
        ),
      ).rejects.toThrow(/no platform fee rule is in force/i);
    });
  });

  it("resolves the rule once one is in force, and lists it", async () => {
    await inRollback(async (tx) => {
      const actorUserId = await seedOperator(tx);
      const institutionId = await seedInstitution(tx);
      const listedBefore = await listFeeRules(tx as unknown as Database);

      const created = await createFeeRule(
        actorUserId,
        baseInput,
        tx as unknown as Database,
        SAVED_AT,
      );

      const resolved = await requireFeeRuleInForce(
        institutionId,
        new Date("2026-09-02T00:00:00.000Z"),
        tx as unknown as Database,
      );

      expect(resolved.basisPoints).toBe(250);

      const listedAfter = await listFeeRules(tx as unknown as Database);

      expect(listedAfter).toHaveLength(listedBefore.length + 1);
      expect(listedAfter.some((entry) => entry.id === created.id)).toBe(true);
    });
  });

  it("lists the display name of an institution rule and null for a global rule", async () => {
    await inRollback(async (tx) => {
      const actorUserId = await seedOperator(tx);
      const institutionId = await seedInstitution(tx);
      const global = await createFeeRule(
        actorUserId,
        baseInput,
        tx as unknown as Database,
        SAVED_AT,
      );
      const scoped = await createFeeRule(
        actorUserId,
        { ...baseInput, institutionId },
        tx as unknown as Database,
        SAVED_AT,
      );

      const listed = await listFeeRules(tx as unknown as Database);

      const entryOf = (id: string) => listed.find((entry) => entry.id === id);
      expect(entryOf(global.id)?.institutionName).toBeNull();
      expect(entryOf(scoped.id)?.institutionName).toBe("Fee Rule Fixture");
    });
  });
});

describe.skipIf(skipWithoutDatabase)("fee-rule institution conflict (real database)", () => {
  const giveMembership = async (tx: Tx, institutionId: string, userId: string): Promise<void> => {
    await tx.insert(institutionMemberships).values({
      institutionId,
      userId,
      membershipRole: "institution_member",
      status: "active",
    });
  };

  const auditRowsBy = async (tx: Tx, actorUserId: string) =>
    tx
      .select({
        actorUserId: platformOpsAuditLogs.actorUserId,
        targetInstitutionId: platformOpsAuditLogs.targetInstitutionId,
        eventType: platformOpsAuditLogs.eventType,
      })
      .from(platformOpsAuditLogs)
      .where(eq(platformOpsAuditLogs.actorUserId, actorUserId));

  it("refuses an operator holding a membership in the rule's institution, writing neither rule nor audit", async () => {
    await inRollback(async (tx) => {
      const actorUserId = await seedOperator(tx);
      const institutionId = await seedInstitution(tx);
      await giveMembership(tx, institutionId, actorUserId);
      const rulesBefore = await countFeeRules(tx);

      await expect(
        createFeeRule(
          actorUserId,
          { ...baseInput, institutionId },
          tx as unknown as Database,
          SAVED_AT,
        ),
      ).rejects.toMatchObject({ code: "operator_actor_conflicted", status: 403 });

      expect(await countFeeRules(tx)).toBe(rulesBefore);
      expect(await auditRowsBy(tx, actorUserId)).toHaveLength(0);
    });
  });

  it("refuses a platform_ops account recording a rule, writing neither rule nor audit row", async () => {
    await inRollback(async (tx) => {
      const actorUserId = await seedOperator(tx, "platform_ops");
      const rulesBefore = await countFeeRules(tx);

      await expect(
        createFeeRule(actorUserId, baseInput, tx as unknown as Database, SAVED_AT),
      ).rejects.toMatchObject({ code: "operator_actor_not_platform_ops", status: 403 });

      expect(await countFeeRules(tx)).toBe(rulesBefore);
      expect(await auditRowsBy(tx, actorUserId)).toHaveLength(0);
    });
  });

  it("lets the same operator write a rule for an institution it has no relationship to, with one audit row naming it", async () => {
    await inRollback(async (tx) => {
      const actorUserId = await seedOperator(tx);
      const tiedInstitutionId = await seedInstitution(tx);
      const unrelatedInstitutionId = await seedInstitution(tx);
      await giveMembership(tx, tiedInstitutionId, actorUserId);

      const rule = await createFeeRule(
        actorUserId,
        { ...baseInput, institutionId: unrelatedInstitutionId },
        tx as unknown as Database,
        SAVED_AT,
      );

      expect(rule.institutionId).toBe(unrelatedInstitutionId);
      expect(await auditRowsBy(tx, actorUserId)).toEqual([
        {
          actorUserId,
          targetInstitutionId: unrelatedInstitutionId,
          eventType: "finance_fee_rule_created",
        },
      ]);
    });
  });
});
