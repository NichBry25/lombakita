// @vitest-environment node

// The banner of the staff repost list against real rows. Alerts are raised and cleared through the
// worker's own functions, and runs are started through startInstagramWorkerRun. Every case runs in a
// transaction that is always rolled back, and the transaction is handed to the code as its Database.

import { TransactionRollbackError } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import type { Database } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import {
  clearInstagramWorkerAlert,
  raiseInstagramWorkerAlert,
} from "@/server/instagram-worker/instagram-worker-alert";
import { readInstagramWorkerBanner } from "@/server/instagram-worker/instagram-worker-banner";
import { startInstagramWorkerRun } from "@/server/instagram-worker/instagram-worker-run-store";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;
afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

const inRollback = async (test: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("No test database");
  try {
    await db.transaction(async (tx) => {
      await test(tx as unknown as Database);
      (tx as Tx).rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

// 18:00 WIB on 21 December 2026.
const EVENING = new Date("2026-12-21T11:00:00Z");

// Planted: a clean slate that no production path makes, so the rows the database already holds
// cannot decide a case.
const startFromCleanSlate = async (tx: Database): Promise<void> => {
  await tx.delete(schema.instagramWorkerAlert);
  await tx.delete(schema.instagramWorkerRuns);
};

describe.skipIf(skipWithoutDatabase)("the banner of the staff repost list", () => {
  it("shows nothing before any run and with no alert", async () => {
    await inRollback(async (tx) => {
      await startFromCleanSlate(tx);

      const banner = await readInstagramWorkerBanner(tx, new Date("2026-12-22T02:00:00Z"));

      expect(banner).toBeNull();
    });
  });

  it("shows a raised alert with its cause and the time it began", async () => {
    await inRollback(async (tx) => {
      await startFromCleanSlate(tx);
      await startInstagramWorkerRun(tx, new Date("2026-12-22T01:00:00Z"));
      await raiseInstagramWorkerAlert(
        tx,
        "token_refused",
        new Date("2026-12-22T01:00:00Z"),
        new Date("2026-12-22T01:05:00Z"),
      );

      const banner = await readInstagramWorkerBanner(tx, new Date("2026-12-22T02:00:00Z"));

      expect(banner).toEqual({ cause: "token_refused", since: new Date("2026-12-22T01:00:00Z") });
    });
  });

  it("shows a stale run after 17 hours, worked out on read with no write", async () => {
    await inRollback(async (tx) => {
      await startFromCleanSlate(tx);
      await startInstagramWorkerRun(tx, EVENING);

      const at0859 = await readInstagramWorkerBanner(tx, new Date("2026-12-22T01:59:00Z"));
      const at17Hours = await readInstagramWorkerBanner(tx, new Date("2026-12-22T04:00:00Z"));
      const afterSeventeenHours = await readInstagramWorkerBanner(
        tx,
        new Date("2026-12-22T05:00:00Z"),
      );
      const alertRows = await tx.select().from(schema.instagramWorkerAlert);

      expect(at0859).toBeNull();
      expect(at17Hours).toBeNull();
      expect(afterSeventeenHours).toEqual({ cause: "stale_run", since: EVENING });
      expect(alertRows).toHaveLength(0);
    });
  });

  it("a raised alert comes before a stale run", async () => {
    await inRollback(async (tx) => {
      await startFromCleanSlate(tx);
      await startInstagramWorkerRun(tx, EVENING);
      await raiseInstagramWorkerAlert(tx, "key_refused", EVENING, EVENING);

      const banner = await readInstagramWorkerBanner(tx, new Date("2026-12-22T05:00:00Z"));

      expect(banner).toEqual({ cause: "key_refused", since: EVENING });
    });
  });

  it("a cleared alert with a recent run shows nothing", async () => {
    await inRollback(async (tx) => {
      await startFromCleanSlate(tx);
      await raiseInstagramWorkerAlert(tx, "empty_runs", EVENING, EVENING);
      await clearInstagramWorkerAlert(tx);
      await startInstagramWorkerRun(tx, new Date("2026-12-22T01:00:00Z"));

      const banner = await readInstagramWorkerBanner(tx, new Date("2026-12-22T02:00:00Z"));

      expect(banner).toBeNull();
    });
  });
});
