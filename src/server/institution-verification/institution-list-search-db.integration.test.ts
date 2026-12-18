// @vitest-environment node
//
// THE STAFF INSTITUTION LIST FINDS BY NAME OR SLUG AND SORTS, AGAINST A REAL POSTGRES.
//
// The test calls listInstitutionsForPlatformOps, the function the list route calls, inside a
// transaction that is always rolled back. Every institution it plants carries one made-up word,
// so the other institutions of the shared database never match its searches.

import { afterAll, describe, expect, it } from "vitest";
import { TransactionRollbackError } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/server/db/schema";
import { institutions } from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import type { Database } from "@/server/db/client";
import { listInstitutionsForPlatformOps } from "@/server/institution-verification/verification-service";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end();
});

const inRollback = async (body: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("no database");
  try {
    await db.transaction(async (tx) => {
      await body(tx as unknown as Database);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

const WORD = `zq${Date.now().toString(36)}`;

// Planted oldest first: Zebra, then Alfa, then Mawar.
const plantInstitutions = async (tx: Database): Promise<void> => {
  const planted = [
    { name: `Zebra ${WORD} Indonesia`, slug: `zebra-${WORD}`, at: "2026-01-01T00:00:00Z" },
    { name: `Alfa ${WORD}`, slug: `alfa-${WORD}-indonesia`, at: "2026-02-01T00:00:00Z" },
    { name: `Mawar ${WORD} 100%`, slug: `mawar-${WORD}`, at: "2026-03-01T00:00:00Z" },
  ];
  for (const entry of planted) {
    await tx.insert(institutions).values({
      slug: entry.slug,
      institutionType: "company",
      displayName: entry.name,
      verificationStatus: "verified",
      createdAt: new Date(entry.at),
    });
  }
};

const slugsOf = async (
  tx: Database,
  options: { query?: string; slug?: string; sort?: string },
): Promise<string[]> => {
  const listed = await listInstitutionsForPlatformOps({
    actorRole: "platform_ops",
    db: tx,
    ...options,
  });
  return listed.institutions.map((item) => item.slug).filter((slug) => slug.includes(WORD));
};

describe.skipIf(skipWithoutDatabase)("searching and sorting the staff institution list", () => {
  it("finds a word in the name or in the slug, needs every typed word, and sorts newest or by name", async () => {
    await inRollback(async (tx) => {
      await plantInstitutions(tx);

      expect({
        newest: await slugsOf(tx, { query: WORD }),
        byName: await slugsOf(tx, { query: WORD, sort: "name" }),
        nameOrSlug: await slugsOf(tx, { query: `indonesia ${WORD}` }),
        everyWord: await slugsOf(tx, { query: `alfa zebra ${WORD}` }),
        typedPercent: await slugsOf(tx, { query: `${WORD} 100%` }),
        percentIsNotAWildcard: await slugsOf(tx, { query: `${WORD} %` }),
        oneSlug: await slugsOf(tx, { slug: `alfa-${WORD}-indonesia` }),
      }).toEqual({
        newest: [`mawar-${WORD}`, `alfa-${WORD}-indonesia`, `zebra-${WORD}`],
        byName: [`alfa-${WORD}-indonesia`, `mawar-${WORD}`, `zebra-${WORD}`],
        nameOrSlug: [`alfa-${WORD}-indonesia`, `zebra-${WORD}`],
        everyWord: [],
        typedPercent: [`mawar-${WORD}`],
        percentIsNotAWildcard: [`mawar-${WORD}`],
        oneSlug: [`alfa-${WORD}-indonesia`],
      });
    });
  });
});
