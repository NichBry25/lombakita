// @vitest-environment node
//
// The fee rule consent and cancellation tables, and the asks_consent column, against a real
// Postgres. Each case runs inside a transaction that is always rolled back, and a refusal runs in a
// nested transaction so the outer one stays usable for the next statement. The database is the
// guard here, so the writes are direct and no service builds them.

import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import { SQL, TransactionRollbackError, sql } from "drizzle-orm";
import postgres from "postgres";
import {
  findPostgresDriverError,
  type PostgresDriverError,
} from "@/server/db/postgres-driver-error";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client) : null;

afterAll(async () => {
  await client?.end();
});

type Database = ReturnType<typeof drizzle>;
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Row = Record<string, unknown>;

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

type Refusal = { code: string; constraint: string };

/** What the database refused with, or a throw when it accepted the write. */
const refusalOf = async (tx: Tx, body: (tx: Tx) => Promise<unknown>): Promise<Refusal> => {
  try {
    await tx.transaction(async (nested) => {
      await body(nested);
    });
  } catch (error) {
    const driverError = findPostgresDriverError(error);
    if (!driverError) throw error;
    const { code, constraint_name: constraintName } = driverError as PostgresDriverError;
    return { code, constraint: constraintName ?? "" };
  }
  throw new Error("expected the database to refuse this write, but it was accepted");
};

const CHECK_VIOLATION = "23514";
const UNIQUE_VIOLATION = "23505";
const NOT_NULL_VIOLATION = "23502";

const rowsOf = async (tx: Tx, query: SQL): Promise<Row[]> =>
  (await tx.execute(query)) as unknown as Row[];

const insertRow = async (tx: Tx, table: string, row: Row): Promise<Row> => {
  const columns = Object.keys(row);
  const columnList = sql.join(
    columns.map((column) => sql.identifier(column)),
    sql`, `,
  );
  const valueList = sql.join(
    columns.map((column) => sql`${row[column]}`),
    sql`, `,
  );
  const rows = await rowsOf(
    tx,
    sql`insert into ${sql.identifier(table)} (${columnList}) values (${valueList}) returning *`,
  );
  return rows[0]!;
};

let seq = 0;
const uniqueSuffix = (): string => `${Date.now()}_${seq++}`;

const plantInstitution = async (tx: Tx): Promise<string> => {
  const suffix = uniqueSuffix();
  const row = await insertRow(tx, "institutions", {
    slug: `fee-consent-schema-${suffix}`,
    institution_type: "company",
    display_name: `Fee Consent Schema ${suffix}`,
  });
  return String(row.id);
};

const plantUser = async (tx: Tx): Promise<string> => {
  const id = randomUUID();
  await insertRow(tx, "users", {
    id,
    email: `fee-consent-schema-${id}@example.test`,
    username: `fee_consent_${id.slice(0, 8)}`,
    candidate_verified_at: new Date().toISOString(),
  });
  return id;
};

const plantFeeRule = async (tx: Tx, institutionId: string): Promise<string> => {
  const row = await insertRow(tx, "finance_fee_rules", {
    institution_id: institutionId,
    currency: "IDR",
    basis_points: 250,
    flat_amount: 0,
    effective_from: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    asks_consent: true,
  });
  return String(row.id);
};

const consentRow = (
  institutionId: string,
  feeRuleId: string,
  userId: string,
  extra: Row = {},
): Row => ({
  institution_id: institutionId,
  fee_rule_id: feeRuleId,
  consented_by_user_id: userId,
  consented_by_role: "institution_owner",
  fee_basis_points: 250,
  fee_flat_amount: 0,
  currency: "IDR",
  ...extra,
});

describe.skipIf(skipWithoutDatabase)("the fee rule consent tables (real database)", () => {
  it("refuses a fee rule insert that leaves asks_consent out", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);

      const refusal = await refusalOf(tx, (nested) =>
        insertRow(nested, "finance_fee_rules", {
          institution_id: institutionId,
          currency: "IDR",
          basis_points: 250,
          flat_amount: 0,
          effective_from: new Date().toISOString(),
        }),
      );

      expect(refusal.code).toBe(NOT_NULL_VIOLATION);
    });
  });

  it("keeps one consent per institution and rule", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const userId = await plantUser(tx);
      const feeRuleId = await plantFeeRule(tx, institutionId);
      await insertRow(
        tx,
        "finance_fee_rule_consents",
        consentRow(institutionId, feeRuleId, userId),
      );

      const refusal = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "finance_fee_rule_consents",
          consentRow(institutionId, feeRuleId, userId, { consented_by_role: "institution_staff" }),
        ),
      );

      expect(refusal.code).toBe(UNIQUE_VIOLATION);
      expect(refusal.constraint).toBe("finance_fee_rule_consents_institution_rule_unique_idx");
    });
  });

  it("refuses a member's consent and a consent with no role", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const userId = await plantUser(tx);
      const feeRuleId = await plantFeeRule(tx, institutionId);

      const memberRefusal = await refusalOf(tx, (nested) =>
        insertRow(
          nested,
          "finance_fee_rule_consents",
          consentRow(institutionId, feeRuleId, userId, { consented_by_role: "institution_member" }),
        ),
      );
      expect(memberRefusal.code).toBe(CHECK_VIOLATION);
      expect(memberRefusal.constraint).toBe("finance_fee_rule_consents_role_chk");

      const withoutRole = consentRow(institutionId, feeRuleId, userId);
      delete withoutRole.consented_by_role;
      const noRoleRefusal = await refusalOf(tx, (nested) =>
        insertRow(nested, "finance_fee_rule_consents", withoutRole),
      );
      expect(noRoleRefusal.code).toBe(NOT_NULL_VIOLATION);
    });
  });

  it("keeps one cancellation per rule, naming who cancelled", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const userId = await plantUser(tx);
      const feeRuleId = await plantFeeRule(tx, institutionId);
      await insertRow(tx, "finance_fee_rule_cancellations", {
        fee_rule_id: feeRuleId,
        cancelled_by_user_id: userId,
      });

      const duplicate = await refusalOf(tx, (nested) =>
        insertRow(nested, "finance_fee_rule_cancellations", {
          fee_rule_id: feeRuleId,
          cancelled_by_user_id: userId,
        }),
      );
      expect(duplicate.code).toBe(UNIQUE_VIOLATION);
      expect(duplicate.constraint).toBe("finance_fee_rule_cancellations_pkey");

      const otherRuleId = await plantFeeRule(tx, institutionId);
      const nobody = await refusalOf(tx, (nested) =>
        insertRow(nested, "finance_fee_rule_cancellations", { fee_rule_id: otherRuleId }),
      );
      expect(nobody.code).toBe(NOT_NULL_VIOLATION);
    });
  });

  it("keeps one notice per rule, institution and kind, and refuses another kind", async () => {
    await inRollback(async (tx) => {
      const institutionId = await plantInstitution(tx);
      const feeRuleId = await plantFeeRule(tx, institutionId);
      const noticeRow = (kind: string): Row => ({
        fee_rule_id: feeRuleId,
        institution_id: institutionId,
        kind,
      });
      await insertRow(tx, "finance_fee_rule_notices", noticeRow("scheduled"));

      const duplicate = await refusalOf(tx, (nested) =>
        insertRow(nested, "finance_fee_rule_notices", noticeRow("scheduled")),
      );
      expect(duplicate.code).toBe(UNIQUE_VIOLATION);
      expect(duplicate.constraint).toBe(
        "finance_fee_rule_notices_fee_rule_id_institution_id_kind_pk",
      );

      await insertRow(tx, "finance_fee_rule_notices", noticeRow("cancelled"));

      const otherKind = await refusalOf(tx, (nested) =>
        insertRow(nested, "finance_fee_rule_notices", noticeRow("reminder")),
      );
      expect(otherKind.code).toBe(CHECK_VIOLATION);
      expect(otherKind.constraint).toBe("finance_fee_rule_notices_kind_chk");
    });
  });
});
