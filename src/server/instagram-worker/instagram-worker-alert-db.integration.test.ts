// @vitest-environment node

// The alert row, its recipients and the two checks that raise it, against real rows. The email
// sender and Sentry are replaced where they are imported, so nothing leaves the test. Every case
// runs in a transaction that is always rolled back, and a row is planted directly only where no
// production path reaches it, and each such place says so.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const state = vi.hoisted(() => ({
  sendAlertEmail: vi.fn(),
  captureMessage: vi.fn(),
}));

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return {
    ...actual,
    serverEnv: {
      ...actual.serverEnv,
      sentryDsn: "https://key@o1.ingest.sentry.io/2",
      appEnv: "test",
    },
  };
});

vi.mock("@sentry/node", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@sentry/node")>();
  return { ...actual, captureMessage: (...args: unknown[]) => state.captureMessage(...args) };
});

vi.mock("@/server/notifications/notification-email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/notifications/notification-email")>();
  return {
    ...actual,
    sendInstagramWorkerAlertEmail: (...args: unknown[]) => state.sendAlertEmail(...args),
  };
});

import { formatWib } from "@/lib/dates/date-format";
import { logger } from "@/lib/logger";
import { INSTAGRAM_WORKER_USER_ID } from "@/server/instagram-worker/instagram-worker-account";
import {
  alertIfInstagramWorkerRunsEmpty,
  alertIfInstagramWorkerStale,
  clearInstagramWorkerAlert,
  raiseAndEmailInstagramWorkerAlert,
  raiseInstagramWorkerAlert,
} from "@/server/instagram-worker/instagram-worker-alert";
import { listInstagramAlertRecipients } from "@/server/instagram-worker/instagram-worker-alert-recipients";
import {
  finishInstagramWorkerRun,
  startInstagramWorkerRun,
  type FinishedInstagramWorkerRunOutcome,
} from "@/server/instagram-worker/instagram-worker-run-store";
import { resolveBaseUrl } from "@/server/notifications/notification-email";

const WORKER = INSTAGRAM_WORKER_USER_ID;
const NOW = new Date("2026-12-22T02:00:00Z");
const HOUR_MS = 60 * 60 * 1000;
const EIGHTEEN_WIB_YESTERDAY = new Date("2026-12-21T11:00:00Z");

const T = (at: Date): string => `${formatWib(at, "longDateTime")} WIB`;
const afterNow = (hours: number): Date => new Date(NOW.getTime() + hours * HOUR_MS);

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

const loggerSpies = {
  info: vi.spyOn(logger, "info"),
  warn: vi.spyOn(logger, "warn"),
  error: vi.spyOn(logger, "error"),
};

beforeEach(() => {
  vi.clearAllMocks();
  state.sendAlertEmail.mockReset();
  state.sendAlertEmail.mockResolvedValue(undefined);
  state.captureMessage.mockReset();
  for (const spy of Object.values(loggerSpies)) spy.mockImplementation(() => undefined);
});

// Planted: a clean slate no production path makes.
const clearAlertAndRuns = async (tx: Database): Promise<void> => {
  await tx.delete(schema.instagramWorkerAlert);
  await tx.delete(schema.instagramWorkerRuns);
};

type AccountOverrides = Partial<typeof schema.users.$inferInsert>;

const seedAccount = async (tx: Database, overrides: AccountOverrides = {}) => {
  const suffix = randomUUID().slice(0, 8);
  const [row] = await tx
    .insert(schema.users)
    .values({
      name: `Staf ${suffix}`,
      email: `staf_${suffix}@example.test`,
      username: `staf_${suffix}`,
      role: "platform_ops",
      emailVerified: NOW,
      candidateVerifiedAt: NOW,
      ...overrides,
    })
    .returning({ id: schema.users.id, email: schema.users.email });
  if (!row) throw new Error("No account row");
  return row;
};

const alertRowOf = async (tx: Database) => {
  const [row] = await tx
    .select()
    .from(schema.instagramWorkerAlert)
    .where(eq(schema.instagramWorkerAlert.id, 1));
  return row;
};

const sentEmailsOf = (): {
  toEmail: string;
  recipientId: string;
  subject: string;
  body: string;
}[] => state.sendAlertEmail.mock.calls.map(([options]) => options);

const finishedRun = async (
  tx: Database,
  startedAt: Date,
  outcome: FinishedInstagramWorkerRunOutcome,
  newPosts: number,
): Promise<void> => {
  const runId = await startInstagramWorkerRun(tx, startedAt);
  await finishInstagramWorkerRun(tx, runId, { outcome, newPosts, drafts: 0 }, startedAt);
};

describe.skipIf(skipWithoutDatabase)("the Instagram worker alert (real database)", () => {
  it("lists every active, unsuspended, verified platform_ops account once, and never the worker", async () => {
    await inRollback(async (tx) => {
      const staff = await seedAccount(tx);
      const unverified = await seedAccount(tx, { emailVerified: null });
      const suspended = await seedAccount(tx, { suspendedAt: NOW });
      const deactivated = await seedAccount(tx, { status: "deactivated" });
      const candidate = await seedAccount(tx, { role: "candidate" });
      // Planted: the worker's address is never verified, so this is the only way to reach the id condition alone.
      await tx.update(schema.users).set({ emailVerified: NOW }).where(eq(schema.users.id, WORKER));

      const recipients = await listInstagramAlertRecipients(tx);

      expect(recipients.filter((entry) => entry.id === staff.id)).toEqual([staff]);
      const listedIds = recipients.map((entry) => entry.id);
      for (const excluded of [unverified, suspended, deactivated, candidate]) {
        expect(listedIds).not.toContain(excluded.id);
      }
      expect(listedIds).not.toContain(WORKER);
      expect(recipients.some((entry) => entry.email.endsWith("@lombakita.invalid"))).toBe(false);
    });
  });

  it("raises a cause once until it clears, and a new cause raises again", async () => {
    await inRollback(async (tx) => {
      await clearAlertAndRuns(tx);

      expect(await raiseInstagramWorkerAlert(tx, "token_refused", NOW, NOW)).toBe(true);
      expect(await alertRowOf(tx)).toMatchObject({
        cause: "token_refused",
        since: NOW,
        alertedAt: NOW,
      });

      expect(await raiseInstagramWorkerAlert(tx, "token_refused", NOW, afterNow(9))).toBe(false);
      expect(await alertRowOf(tx)).toMatchObject({
        cause: "token_refused",
        since: NOW,
        alertedAt: NOW,
      });

      expect(await raiseInstagramWorkerAlert(tx, "key_refused", afterNow(10), afterNow(10))).toBe(
        true,
      );
      expect(await alertRowOf(tx)).toMatchObject({
        cause: "key_refused",
        since: afterNow(10),
        alertedAt: afterNow(10),
      });

      await clearInstagramWorkerAlert(tx);
      expect(await alertRowOf(tx)).toMatchObject({ cause: null, since: null, alertedAt: null });

      expect(await raiseInstagramWorkerAlert(tx, "key_refused", NOW, afterNow(11))).toBe(true);
    });
  });

  it("emails each recipient once with the alert's text and sends nothing for a cause already raised", async () => {
    await inRollback(async (tx) => {
      await clearAlertAndRuns(tx);
      await seedAccount(tx);

      const raised = await raiseAndEmailInstagramWorkerAlert(
        tx,
        { cause: "token_refused", runStartedAt: NOW },
        NOW,
        "run_1",
      );

      expect(raised).toBe(true);
      const recipients = await listInstagramAlertRecipients(tx);
      const expectedBody = `Putaran ${T(NOW)} tidak bisa membaca akun promo karena token Instagram ditolak. Draf baru tidak akan masuk sampai token diganti di Railway. Status ada di ${resolveBaseUrl()}/admin/reposts.`;
      expect(sentEmailsOf()).toEqual(
        recipients.map((recipient) => ({
          toEmail: recipient.email,
          recipientId: recipient.id,
          subject: "Pembaca Instagram berhenti: token ditolak",
          body: expectedBody,
        })),
      );

      const sentBefore = state.sendAlertEmail.mock.calls.length;
      const again = await raiseAndEmailInstagramWorkerAlert(
        tx,
        { cause: "token_refused", runStartedAt: afterNow(9) },
        afterNow(9),
        "run_2",
      );

      expect(again).toBe(false);
      expect(state.sendAlertEmail).toHaveBeenCalledTimes(sentBefore);
    });
  });

  it("a failed send is logged and reported, and the other recipients still get theirs", async () => {
    await inRollback(async (tx) => {
      await clearAlertAndRuns(tx);
      const first = await seedAccount(tx);
      const second = await seedAccount(tx);
      state.sendAlertEmail.mockImplementation(async (options: { toEmail: string }) => {
        if (options.toEmail === first.email) throw new Error("gagal kirim");
      });

      const raised = await raiseAndEmailInstagramWorkerAlert(
        tx,
        { cause: "token_refused", runStartedAt: NOW },
        NOW,
        "run_1",
      );

      expect(raised).toBe(true);
      expect(loggerSpies.error).toHaveBeenCalledWith("instagram.worker.alert_email_failed", {
        recipientId: first.id,
        error: "Error",
      });
      expect(state.captureMessage).toHaveBeenCalledWith(
        "instagram_worker_alert_email_failed",
        expect.objectContaining({ level: "error" }),
      );
      expect(sentEmailsOf().map((sent) => sent.toEmail)).toContain(second.email);
      expect(await alertRowOf(tx)).toMatchObject({ cause: "token_refused" });
    });
  });

  it("sends the stale alert only when the newest run started more than 17 hours ago", async () => {
    await inRollback(async (tx) => {
      await clearAlertAndRuns(tx);
      expect(await alertIfInstagramWorkerStale(tx, NOW)).toBe(false);

      await startInstagramWorkerRun(tx, EIGHTEEN_WIB_YESTERDAY);
      const staff = await seedAccount(tx);

      const atEightFiftyNine = new Date("2026-12-22T01:59:00Z");
      expect(await alertIfInstagramWorkerStale(tx, atEightFiftyNine)).toBe(false);
      expect(state.sendAlertEmail).not.toHaveBeenCalled();
      expect((await alertRowOf(tx))?.cause ?? null).toBeNull();

      const seventeenHoursExactly = new Date("2026-12-22T04:00:00Z");
      expect(await alertIfInstagramWorkerStale(tx, seventeenHoursExactly)).toBe(false);

      const eighteenHours = new Date("2026-12-22T05:00:00Z");
      expect(await alertIfInstagramWorkerStale(tx, eighteenHours)).toBe(true);
      expect(await alertRowOf(tx)).toMatchObject({
        cause: "stale_run",
        since: EIGHTEEN_WIB_YESTERDAY,
      });
      const staffEmail = sentEmailsOf().find((sent) => sent.recipientId === staff.id);
      expect(staffEmail?.subject).toBe("Pembaca Instagram tidak berjalan lebih dari 17 jam");
      expect(staffEmail?.body).toBe(
        `Putaran terakhir dimulai ${T(EIGHTEEN_WIB_YESTERDAY)}. Sejak itu tidak ada putaran baru, jadi draf baru tidak masuk. Periksa layanan worker di Railway. Status ada di ${resolveBaseUrl()}/admin/reposts.`,
      );
      expect(state.captureMessage).toHaveBeenCalledWith(
        "instagram_worker_stale_run",
        expect.objectContaining({ level: "warning" }),
      );
    });
  });

  it("alerts after three finished empty runs and not after two", async () => {
    await inRollback(async (tx) => {
      await clearAlertAndRuns(tx);
      const staff = await seedAccount(tx);
      const first = new Date(NOW.getTime() - 18 * HOUR_MS);
      const second = new Date(NOW.getTime() - 9 * HOUR_MS);

      await finishedRun(tx, first, "completed", 0);
      await finishedRun(tx, second, "completed", 0);
      expect(await alertIfInstagramWorkerRunsEmpty(tx, NOW, "run_2")).toBe(false);

      await finishedRun(tx, NOW, "completed", 0);
      expect(await alertIfInstagramWorkerRunsEmpty(tx, NOW, "run_3")).toBe(true);

      expect(await alertRowOf(tx)).toMatchObject({ cause: "empty_runs", since: first });
      const staffEmail = sentEmailsOf().find((sent) => sent.recipientId === staff.id);
      expect(staffEmail?.subject).toBe("Pembaca Instagram 3 kali tidak menemukan postingan baru");
      expect(staffEmail?.body).toBe(
        `Putaran ${T(first)}, ${T(second)} dan ${T(NOW)} tidak menemukan postingan baru dari @lomba_mahasiswa, @infolomba, @info_beasiswa dan @info.lomba.beasiswa. Periksa apakah akun itu masih aktif dan token masih berlaku.`,
      );

      await clearAlertAndRuns(tx);
      await finishedRun(tx, first, "completed", 0);
      await finishedRun(tx, second, "completed", 2);
      await finishedRun(tx, NOW, "completed", 0);
      expect(await alertIfInstagramWorkerRunsEmpty(tx, NOW, "run_4")).toBe(false);

      await clearAlertAndRuns(tx);
      await finishedRun(tx, first, "failed", 0);
      await finishedRun(tx, second, "config_missing", 0);
      await finishedRun(tx, NOW, "completed", 0);
      expect(await alertIfInstagramWorkerRunsEmpty(tx, NOW, "run_5")).toBe(true);
    });
  });
});
