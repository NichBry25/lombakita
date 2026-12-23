// @vitest-environment node
//
// The logo key of the verification summary, read through the real
// loadInstitutionVerificationSummaryBySlug against a real Postgres. The two workspaces live inside a
// transaction that is always rolled back.

import { afterAll, describe, expect, it } from "vitest";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { TransactionRollbackError } from "drizzle-orm";
import postgres from "postgres";
import { institutions } from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import {
  NEW_INSTITUTION_DEFAULT_STATUS,
  loadInstitutionVerificationSummaryBySlug,
} from "@/server/institution-workspace/institution-service";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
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

const plantWorkspace = async (
  tx: Tx,
  suffix: string,
  logoR2Key: string | null,
): Promise<string> => {
  const [row] = await tx
    .insert(institutions)
    .values({
      slug: `summary-logo-${suffix}-${Date.now()}`,
      institutionType: "company",
      displayName: `Summary Logo ${suffix}`,
      status: NEW_INSTITUTION_DEFAULT_STATUS,
      logoR2Key,
    })
    .returning({ slug: institutions.slug });
  return row!.slug;
};

describe.skipIf(skipWithoutDatabase)("the logo key of the verification summary", () => {
  it("is the logo key of the institution that was asked for and not of another one", async () => {
    await inRollback(async (tx) => {
      const askedSlug = await plantWorkspace(tx, "asked", "institutions/asked/logo.png");
      await plantWorkspace(tx, "other", "institutions/other/logo.png");

      const summary = await loadInstitutionVerificationSummaryBySlug(
        askedSlug,
        tx as unknown as Database,
      );

      expect(summary?.logoR2Key).toBe("institutions/asked/logo.png");
    });
  });

  it("is null for an institution with no logo while another one has a logo", async () => {
    await inRollback(async (tx) => {
      const bareSlug = await plantWorkspace(tx, "bare", null);
      await plantWorkspace(tx, "with-logo", "institutions/with-logo/logo.png");

      const summary = await loadInstitutionVerificationSummaryBySlug(
        bareSlug,
        tx as unknown as Database,
      );

      expect(summary?.logoR2Key).toBeNull();
    });
  });
});
