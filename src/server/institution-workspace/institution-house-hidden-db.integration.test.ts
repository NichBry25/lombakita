// @vitest-environment node
//
// The house workspace has no public page and is not in the sitemap, read through the real
// getPublicInstitution and listSitemapInstitutions against a real Postgres. The workspace that is
// planted for the sitemap case lives inside a transaction that is always rolled back.

import { afterAll, describe, expect, it } from "vitest";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { TransactionRollbackError } from "drizzle-orm";
import postgres from "postgres";
import { institutions } from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { NEW_INSTITUTION_DEFAULT_STATUS } from "@/server/institution-workspace/institution-service";
import {
  ANONYMOUS_INSTITUTION_VIEWER,
  getPublicInstitution,
  listSitemapInstitutions,
} from "@/server/institution-workspace/institution-public-service";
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

const HOUSE_WORKSPACE_SLUG = "info-lomba";

const plantUnsuspendedWorkspace = async (tx: Tx): Promise<string> => {
  const suffix = `${Date.now()}-house-hidden`;
  const [row] = await tx
    .insert(institutions)
    .values({
      slug: `house-hidden-${suffix}`,
      institutionType: "company",
      displayName: `House Hidden ${suffix}`,
      status: NEW_INSTITUTION_DEFAULT_STATUS,
    })
    .returning({ slug: institutions.slug });
  return row!.slug;
};

describe.skipIf(skipWithoutDatabase)("the house workspace is hidden from the public", () => {
  it("the house workspace has no public page", async () => {
    await inRollback(async (tx) => {
      const page = await getPublicInstitution(
        HOUSE_WORKSPACE_SLUG,
        ANONYMOUS_INSTITUTION_VIEWER,
        tx as unknown as Database,
      );

      expect(page).toBeNull();
    });
  });

  it("the house workspace is not in the sitemap", async () => {
    await inRollback(async (tx) => {
      const planted = await plantUnsuspendedWorkspace(tx);

      const entries = await listSitemapInstitutions(tx as unknown as Database);
      const slugs = entries.map((entry) => entry.slug);

      expect(slugs).not.toContain(HOUSE_WORKSPACE_SLUG);
      expect(slugs).toContain(planted);
    });
  });
});
