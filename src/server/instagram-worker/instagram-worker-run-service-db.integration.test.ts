// @vitest-environment node

// One run of the Instagram worker through runInstagramWorker against real rows. The outside model,
// the Instagram functions, storage, the email sender and Sentry are replaced where they are
// imported, so no request leaves the test. A row is planted directly only where no production path
// reaches it, and each such place says so. Every case runs in a transaction that is always rolled
// back.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import sharp from "sharp";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const state = vi.hoisted(() => ({
  transaction: null as Database | null,
  storedObjects: new Map<string, { sizeBytes: number; contentType: string | null }>(),
  objectBytes: new Map<string, Uint8Array>(),
  create: vi.fn(),
  fetchRecentMedia: vi.fn(),
  downloadImage: vi.fn(),
  readPost: vi.fn(),
  realReadPost: null as null | ((...args: unknown[]) => Promise<unknown>),
  sendAlertEmail: vi.fn(),
  captureMessage: vi.fn(),
}));

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return {
    ...actual,
    serverEnv: {
      ...actual.serverEnv,
      instagramDiscoveryToken: "tokenUji5521abcdefghij",
      instagramBusinessAccountId: "17841400000000001",
      anthropicApiKey: `sk-ant-${"e".repeat(40)}`,
      sentryDsn: "https://key@o1.ingest.sentry.io/2",
      appEnv: "test",
    },
  };
});

// The SDK's own classes stay real, so an error built in a test is an error the service recognises.
vi.mock("@anthropic-ai/sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@anthropic-ai/sdk")>();
  class FakeAnthropic extends actual.default {
    constructor(options: ConstructorParameters<typeof actual.default>[0]) {
      super(options);
      Object.assign(this, { messages: { create: state.create } });
    }
  }
  return { ...actual, default: FakeAnthropic };
});

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const spiedEnqueues = Object.fromEntries(
    Object.keys(actual)
      .filter((name) => name.startsWith("enqueue"))
      .map((name) => [name, vi.fn(async () => ({}))]),
  );
  return { ...actual, ...spiedEnqueues };
});

vi.mock("@/server/storage/r2.client", () => ({
  isR2Available: () => true,
  generatePresignedPutUrl: async (fileKey: string) => `https://r2.test/${fileKey}?signed=1`,
  generatePresignedGetUrl: async (fileKey: string) => `https://r2.test/get/${fileKey}?signed=1`,
  headObject: async (fileKey: string) => state.storedObjects.get(fileKey) ?? null,
  readObjectHead: async (fileKey: string) => state.objectBytes.get(fileKey) ?? new Uint8Array(0),
  deleteObject: async () => undefined,
  putObject: async (fileKey: string, bytes: Uint8Array, contentType: string) => {
    state.storedObjects.set(fileKey, { sizeBytes: bytes.length, contentType });
    state.objectBytes.set(fileKey, bytes);
  },
}));

// The real error class stays, so a refusal built in a test is one the worker recognises.
vi.mock("@/server/instagram-worker/instagram-graph-client", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/instagram-worker/instagram-graph-client")>();
  return {
    ...actual,
    fetchRecentInstagramMedia: (...args: unknown[]) => state.fetchRecentMedia(...args),
    downloadInstagramImage: (...args: unknown[]) => state.downloadImage(...args),
  };
});

// The spy answers with the real function unless a case says otherwise.
vi.mock("@/server/instagram-worker/instagram-promo-post", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/instagram-worker/instagram-promo-post")>();
  state.realReadPost = actual.readAndRecordPromoPost as (...args: unknown[]) => Promise<unknown>;
  return { ...actual, readAndRecordPromoPost: (...args: unknown[]) => state.readPost(...args) };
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

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => state.transaction ?? actual.getDb() };
});

import { serverEnv } from "@/config/env.server";
import { formatWib } from "@/lib/dates/date-format";
import { logger } from "@/lib/logger";
import {
  InstagramGraphError,
  type InstagramMedia,
} from "@/server/instagram-worker/instagram-graph-client";
import { PROMO_INSTAGRAM_ACCOUNTS } from "@/server/instagram-worker/instagram-promo-accounts";
import type { RunStopReason } from "@/server/instagram-worker/instagram-promo-post";
import { INSTAGRAM_WORKER_USER_ID } from "@/server/instagram-worker/instagram-worker-account";
import { listInstagramAlertRecipients } from "@/server/instagram-worker/instagram-worker-alert-recipients";
import { runInstagramWorker } from "@/server/instagram-worker/instagram-worker-run-service";
import { readNewestRunStartedAt } from "@/server/instagram-worker/instagram-worker-run-store";
import { resolveBaseUrl } from "@/server/notifications/notification-email";

const WORKER = INSTAGRAM_WORKER_USER_ID;
const NOW = new Date("2026-12-22T02:00:00Z");
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const SENTINEL = "SENTINEL-KETERANGAN-9154";
const TOKEN = "tokenUji5521abcdefghij";
const CRED = { token: TOKEN, businessAccountId: "17841400000000001" };
const VALID_KEY = `sk-ant-${"e".repeat(40)}`;
const PNG_BYTES = new Uint8Array(
  await sharp({ create: { width: 1, height: 1, channels: 3, background: "#ffffff" } })
    .png()
    .toBuffer(),
);
const DOWNLOADED_PNG = { bytes: PNG_BYTES, contentType: "image/png" };
const DATE_NOT_PRINTED = { day: 0, month: 0, year: 0 };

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
      state.transaction = tx as unknown as Database;
      await test(tx as unknown as Database);
      (tx as Tx).rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  } finally {
    state.transaction = null;
  }
};

const loggerSpies = {
  info: vi.spyOn(logger, "info"),
  warn: vi.spyOn(logger, "warn"),
  error: vi.spyOn(logger, "error"),
};

const loggedText = (): string =>
  JSON.stringify([
    loggerSpies.info.mock.calls,
    loggerSpies.warn.mock.calls,
    loggerSpies.error.mock.calls,
  ]);

type Settings = {
  instagramDiscoveryToken: string | undefined;
  instagramBusinessAccountId: string | undefined;
  anthropicApiKey: string | undefined;
};

const settings = serverEnv as unknown as Settings;

const resetSpiesAndSettings = (): void => {
  state.transaction = null;
  state.storedObjects.clear();
  state.objectBytes.clear();
  state.create.mockReset();
  state.fetchRecentMedia.mockReset();
  state.fetchRecentMedia.mockResolvedValue([]);
  state.downloadImage.mockReset();
  state.readPost.mockReset();
  state.readPost.mockImplementation((...args: unknown[]) => {
    if (!state.realReadPost) throw new Error("The real reader was not captured");
    return state.realReadPost(...args);
  });
  state.sendAlertEmail.mockReset();
  state.sendAlertEmail.mockResolvedValue(undefined);
  state.captureMessage.mockReset();
  for (const spy of Object.values(loggerSpies)) {
    spy.mockClear();
    spy.mockImplementation(() => undefined);
  }
  settings.instagramDiscoveryToken = TOKEN;
  settings.instagramBusinessAccountId = "17841400000000001";
  settings.anthropicApiKey = VALID_KEY;
};

beforeEach(resetSpiesAndSettings);

// ── Posts and feeds ──────────────────────────────────────────────────────────────────────────

const freshPostId = (): string =>
  Array.from({ length: 17 }, () => Math.floor(Math.random() * 10)).join("");

const postOf = (): InstagramMedia => ({
  id: freshPostId(),
  caption: `Info lomba ${SENTINEL}`,
  mediaType: "IMAGE",
  mediaUrl: "https://scontent.cdninstagram.com/p.jpg",
  imageUrls: ["https://scontent.cdninstagram.com/p.jpg"],
  imageCount: 1,
  hasChildrenList: false,
  permalink: "https://www.instagram.com/p/AAA/",
  timestamp: new Date(NOW.getTime() - DAY_MS),
});

type Feed = InstagramMedia[] | Error;

const stageFeeds = (feeds: Record<string, Feed>): void => {
  state.fetchRecentMedia.mockImplementation(async (account: string) => {
    const feed = feeds[account] ?? [];
    if (feed instanceof Error) throw feed;
    return feed;
  });
};

const stageOnePostPerPromoAccount = (): InstagramMedia[] => {
  const posts = PROMO_INSTAGRAM_ACCOUNTS.map(() => postOf());
  const feeds: Record<string, Feed> = {};
  PROMO_INSTAGRAM_ACCOUNTS.forEach((account, index) => {
    feeds[account] = [posts[index] as InstagramMedia];
  });
  stageFeeds(feeds);
  return posts;
};

const recorded = (outcome: string, draftId: string | null = null) => ({
  kind: "recorded",
  outcome,
  draftId,
});

const everyReadAnswers = (answer: unknown): void => {
  state.readPost.mockResolvedValue(answer);
};

// ── Reads of the database ────────────────────────────────────────────────────────────────────

// Planted: a clean slate no production path makes.
const clearAlertAndRuns = async (tx: Database): Promise<void> => {
  await tx.delete(schema.instagramWorkerAlert);
  await tx.delete(schema.instagramWorkerRuns);
};

const seedStaff = async (tx: Database): Promise<string> => {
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
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No staff row");
  return row.id;
};

const startFromCleanSlateWithStaff = async (tx: Database): Promise<void> => {
  await clearAlertAndRuns(tx);
  await seedStaff(tx);
};

const runRowsOf = (tx: Database) =>
  tx.select().from(schema.instagramWorkerRuns).orderBy(asc(schema.instagramWorkerRuns.startedAt));

const alertCauseOf = async (tx: Database): Promise<string | null> => {
  const [row] = await tx
    .select()
    .from(schema.instagramWorkerAlert)
    .where(eq(schema.instagramWorkerAlert.id, 1));
  return row?.cause ?? null;
};

const alertSinceOf = async (tx: Database): Promise<Date | null> => {
  const [row] = await tx
    .select()
    .from(schema.instagramWorkerAlert)
    .where(eq(schema.instagramWorkerAlert.id, 1));
  return row?.since ?? null;
};

const emailsSent = (): { toEmail: string; recipientId: string; subject: string; body: string }[] =>
  state.sendAlertEmail.mock.calls.map(([options]) => options);

const expectOneEmailPerRecipient = async (tx: Database, subject: string): Promise<void> => {
  const recipients = await listInstagramAlertRecipients(tx);
  const sent = emailsSent();
  expect(sent.map((email) => email.recipientId)).toEqual(recipients.map((entry) => entry.id));
  expect(sent.every((email) => email.subject === subject)).toBe(true);
};

const adminRepostsLine = (): string => `Status ada di ${resolveBaseUrl()}/admin/reposts.`;

const configMissingBody = (keys: string, at: Date): string =>
  `Putaran ${T(at)} tidak berjalan karena pengaturan ${keys} di Railway kosong atau tidak valid. Draf baru tidak akan masuk sampai pengaturannya diperbaiki di Railway. ${adminRepostsLine()}`;

// ── The model's answer for the real-reading case ─────────────────────────────────────────────

const freshPart = (): string => randomUUID().slice(0, 8);

const judulOf = (suffix: string): string => `Olimpiade Sains ${suffix}`;

const answerOf = (suffix: string) => ({
  competition_name: judulOf(suffix),
  organizer_name: "Himpunan Uji",
  source_account: "@infolomba",
  organizer_instagram_handle: "himpunanuji",
  organizer_website: "",
  cabang: [
    {
      competition_title: "Cabang Olimpiade",
      registration_link: `https://lomba.example/daftar/${suffix}`,
      guidebook_link: "",
      contacts: [{ name: "Panitia Uji", phone: "0812-3456-7890", role: "Ketua" }],
      location_type: "online",
      city: "",
      registration_open: { day: 1, month: 12, year: 2026 },
      registration_close: { day: 30, month: 12, year: 2026 },
      registration_close_time: "",
      event_start: DATE_NOT_PRINTED,
      event_end: DATE_NOT_PRINTED,
      audience: ["mahasiswa"],
      mode: "individual",
      team_min: null,
      team_max: null,
      fee_state: "free",
      fee_waves: [],
      fee_basis: "",
      prize_total_idr: null,
      prize_first_idr: null,
      topics: ["olympiad"],
      description: "",
    },
  ],
  reading_checks: [],
});

const replyWithAnswer = (answer: unknown) => ({
  stop_reason: "end_turn",
  content: [{ type: "text", text: JSON.stringify(answer) }],
  usage: { input_tokens: 1200, output_tokens: 300 },
});

// ── The tests ────────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)("one run of the Instagram worker (real database)", () => {
  it("reads each promo account once in list order and hands each post over with the run's time and the credentials, then records a completed run", async () => {
    await inRollback(async (tx) => {
      await startFromCleanSlateWithStaff(tx);
      const posts = stageOnePostPerPromoAccount();
      state.readPost
        .mockResolvedValueOnce(recorded("draft_created", "d1"))
        .mockResolvedValueOnce(recorded("borderline_draft", "d2"))
        .mockResolvedValueOnce(recorded("duplicate"))
        .mockResolvedValueOnce({ kind: "already_claimed" });

      const summary = await runInstagramWorker(tx, NOW);

      const [run] = await runRowsOf(tx);
      expect(summary).toEqual({
        runId: run?.id,
        outcome: "completed",
        newPosts: 3,
        drafts: 2,
        outcomes: { draft_created: 1, borderline_draft: 1, duplicate: 1 },
      });
      expect(state.fetchRecentMedia).toHaveBeenCalledTimes(4);
      PROMO_INSTAGRAM_ACCOUNTS.forEach((account, index) => {
        expect(state.fetchRecentMedia).toHaveBeenNthCalledWith(index + 1, account, CRED);
      });
      expect(state.readPost).toHaveBeenCalledTimes(4);
      expect(state.readPost).toHaveBeenNthCalledWith(1, posts[0], "lomba_mahasiswa", {
        db: tx,
        now: NOW,
        credentials: CRED,
      });
      expect(run).toMatchObject({ startedAt: NOW, outcome: "completed", newPosts: 3, drafts: 2 });
      expect(run?.finishedAt).not.toBeNull();
      expect(state.sendAlertEmail).not.toHaveBeenCalled();
      expect(state.captureMessage).not.toHaveBeenCalled();
      expect(await alertCauseOf(tx)).toBeNull();
    });
  });

  it("too old and already claimed posts are not new", async () => {
    await inRollback(async (tx) => {
      await startFromCleanSlateWithStaff(tx);
      stageFeeds({ lomba_mahasiswa: [postOf(), postOf()] });
      state.readPost
        .mockResolvedValueOnce({ kind: "too_old" })
        .mockResolvedValueOnce({ kind: "already_claimed" });

      const summary = await runInstagramWorker(tx, NOW);

      expect(summary).toMatchObject({ outcome: "completed", newPosts: 0, drafts: 0 });
    });
  });

  it("a missing or malformed setting ends the run as config_missing before any call and alerts at once", async () => {
    await inRollback(async (tx) => {
      await startFromCleanSlateWithStaff(tx);
      settings.instagramDiscoveryToken = undefined;

      const summary = await runInstagramWorker(tx, NOW);

      expect(summary).toMatchObject({ outcome: "config_missing", newPosts: 0 });
      expect(state.fetchRecentMedia).not.toHaveBeenCalled();
      expect(state.readPost).not.toHaveBeenCalled();
      const [run] = await runRowsOf(tx);
      expect(run?.outcome).toBe("config_missing");
      expect(state.captureMessage).toHaveBeenCalledWith(
        "instagram_worker_config_missing",
        expect.objectContaining({ level: "error" }),
      );
      expect(await alertCauseOf(tx)).toBe("config_missing");
      expect(await alertSinceOf(tx)).toEqual(NOW);
      await expectOneEmailPerRecipient(tx, "Pembaca Instagram berhenti: pengaturan belum lengkap");
      expect(emailsSent()[0]?.body).toBe(configMissingBody("INSTAGRAM_DISCOVERY_TOKEN", NOW));
    });

    const malformedCases = [
      {
        setting: "instagramBusinessAccountId",
        value: "17841-abc",
        key: "INSTAGRAM_BUSINESS_ACCOUNT_ID",
      },
      { setting: "anthropicApiKey", value: "kunci-salah", key: "ANTHROPIC_API_KEY" },
    ] as const;
    for (const { setting, value, key } of malformedCases) {
      resetSpiesAndSettings();
      await inRollback(async (tx) => {
        await startFromCleanSlateWithStaff(tx);
        settings[setting] = value;

        const summary = await runInstagramWorker(tx, NOW);

        expect(summary.outcome).toBe("config_missing");
        expect(emailsSent()[0]?.body).toBe(configMissingBody(key, NOW));
        expect(JSON.stringify(emailsSent())).not.toContain(value);
        expect(loggedText()).not.toContain(value);
      });
    }
  });

  it("the same cause emails once, a completed run clears it, and the cause emails again after", async () => {
    await inRollback(async (tx) => {
      await startFromCleanSlateWithStaff(tx);
      const recipients = await listInstagramAlertRecipients(tx);
      settings.instagramDiscoveryToken = undefined;

      await runInstagramWorker(tx, NOW);
      expect(state.sendAlertEmail).toHaveBeenCalledTimes(recipients.length);

      await runInstagramWorker(tx, afterNow(9));
      expect(state.sendAlertEmail).toHaveBeenCalledTimes(recipients.length);
      expect(await alertSinceOf(tx)).toEqual(NOW);

      settings.instagramDiscoveryToken = TOKEN;
      stageFeeds({ lomba_mahasiswa: [postOf()] });
      state.readPost.mockResolvedValueOnce(recorded("draft_created", "d1"));
      const completed = await runInstagramWorker(tx, afterNow(18));
      expect(completed.outcome).toBe("completed");
      expect(await alertCauseOf(tx)).toBeNull();

      settings.instagramDiscoveryToken = undefined;
      await runInstagramWorker(tx, afterNow(27));
      expect(state.sendAlertEmail).toHaveBeenCalledTimes(recipients.length * 2);
    });
  });

  it("a refused Instagram token stops the run at once and alerts", async () => {
    await inRollback(async (tx) => {
      await startFromCleanSlateWithStaff(tx);
      stageFeeds({ lomba_mahasiswa: new InstagramGraphError("token_refused", 401, null) });

      const summary = await runInstagramWorker(tx, NOW);

      expect(summary.outcome).toBe("token_refused");
      expect(state.fetchRecentMedia).toHaveBeenCalledTimes(1);
      expect(state.readPost).not.toHaveBeenCalled();
      expect(state.captureMessage).toHaveBeenCalledWith(
        "instagram_worker_token_refused",
        expect.objectContaining({ level: "error" }),
      );
      expect(await alertCauseOf(tx)).toBe("token_refused");
      await expectOneEmailPerRecipient(tx, "Pembaca Instagram berhenti: token ditolak");
      expect(emailsSent()[0]?.body).toBe(
        `Putaran ${T(NOW)} tidak bisa membaca akun promo karena token Instagram ditolak. Draf baru tidak akan masuk sampai token diganti di Railway. Status ada di ${resolveBaseUrl()}/admin/reposts.`,
      );
    });
  });

  it("a stopped post ends the run, and each stop takes its outcome and its alert", async () => {
    const stops: {
      reason: RunStopReason;
      outcome: string;
      cause: string | null;
      subject: string | null;
    }[] = [
      {
        reason: "key_refused",
        outcome: "key_refused",
        cause: "key_refused",
        subject: "Pembaca Instagram berhenti: kunci Isian AI ditolak",
      },
      {
        reason: "model_refused",
        outcome: "failed",
        cause: "readings_failed",
        subject: "Pembaca Instagram berhenti: Isian AI menolak permintaan",
      },
      {
        reason: "token_refused",
        outcome: "token_refused",
        cause: "token_refused",
        subject: "Pembaca Instagram berhenti: token ditolak",
      },
      { reason: "reading_unavailable", outcome: "failed", cause: null, subject: null },
      { reason: "actor_refused", outcome: "failed", cause: null, subject: null },
    ];

    for (const stop of stops) {
      resetSpiesAndSettings();
      await inRollback(async (tx) => {
        await startFromCleanSlateWithStaff(tx);
        stageFeeds({ lomba_mahasiswa: [postOf(), postOf()] });
        state.readPost.mockResolvedValueOnce({ kind: "run_stopped", reason: stop.reason });

        const summary = await runInstagramWorker(tx, NOW);

        expect(summary).toMatchObject({ outcome: stop.outcome, newPosts: 1 });
        expect(state.readPost).toHaveBeenCalledTimes(1);
        expect(state.fetchRecentMedia).toHaveBeenCalledTimes(1);
        expect(await alertCauseOf(tx)).toBe(stop.cause);
        expect(state.captureMessage).toHaveBeenCalledWith(
          `instagram_worker_${stop.reason}`,
          expect.objectContaining({ level: "error" }),
        );
        if (stop.subject) {
          await expectOneEmailPerRecipient(tx, stop.subject);
        } else {
          expect(state.sendAlertEmail).not.toHaveBeenCalled();
        }
      });
    }
  });

  it("an unreadable account does not stop the others, and the run ends failed with a warning and no email", async () => {
    await inRollback(async (tx) => {
      await startFromCleanSlateWithStaff(tx);
      stageFeeds({
        lomba_mahasiswa: [postOf()],
        infolomba: new InstagramGraphError("rate_limited", 400, 4),
        info_beasiswa: [postOf()],
        "info.lomba.beasiswa": [postOf()],
      });
      everyReadAnswers(recorded("draft_created", "d1"));

      const summary = await runInstagramWorker(tx, NOW);

      expect(summary).toMatchObject({ outcome: "failed", newPosts: 3, drafts: 3 });
      expect(state.fetchRecentMedia).toHaveBeenCalledTimes(4);
      expect(state.captureMessage).toHaveBeenCalledWith("instagram_worker_account_unreadable", {
        level: "warning",
        tags: { instagramWorkerProblem: "account_unreadable" },
        extra: { runId: summary.runId, account: "infolomba" },
      });
      expect(loggerSpies.warn).toHaveBeenCalledWith("instagram.worker.account_unreadable", {
        runId: summary.runId,
        account: "infolomba",
        errorKind: "rate_limited",
      });
      expect(state.sendAlertEmail).not.toHaveBeenCalled();
    });
  });

  it("a run where every reading failed ends failed with a warning and no email", async () => {
    await inRollback(async (tx) => {
      await startFromCleanSlateWithStaff(tx);
      stageOnePostPerPromoAccount();
      everyReadAnswers(recorded("reading_failed"));

      const summary = await runInstagramWorker(tx, NOW);

      expect(summary).toMatchObject({ outcome: "failed", newPosts: 4, drafts: 0 });
      expect(state.captureMessage).toHaveBeenCalledWith(
        "instagram_worker_readings_failed",
        expect.objectContaining({ level: "warning" }),
      );
      expect(state.sendAlertEmail).not.toHaveBeenCalled();
    });

    resetSpiesAndSettings();
    await inRollback(async (tx) => {
      await startFromCleanSlateWithStaff(tx);
      stageOnePostPerPromoAccount();
      state.readPost.mockResolvedValue(recorded("reading_failed"));
      state.readPost.mockResolvedValueOnce(recorded("carousel"));

      const summary = await runInstagramWorker(tx, NOW);

      expect(summary.outcome).toBe("failed");
    });

    resetSpiesAndSettings();
    await inRollback(async (tx) => {
      await startFromCleanSlateWithStaff(tx);
      stageOnePostPerPromoAccount();
      state.readPost.mockResolvedValue(recorded("reading_failed"));
      state.readPost.mockResolvedValueOnce(recorded("duplicate"));

      const summary = await runInstagramWorker(tx, NOW);

      expect(summary.outcome).toBe("completed");
    });
  });

  it("the call cap stops the run's readings with a warning and no email", async () => {
    await inRollback(async (tx) => {
      await startFromCleanSlateWithStaff(tx);
      stageFeeds({ lomba_mahasiswa: [postOf(), postOf()] });
      state.readPost.mockResolvedValueOnce({ kind: "cap_reached" });

      const summary = await runInstagramWorker(tx, NOW);

      expect(state.readPost).toHaveBeenCalledTimes(1);
      expect(state.fetchRecentMedia).toHaveBeenCalledTimes(1);
      expect(summary).toMatchObject({ outcome: "completed", newPosts: 1 });
      expect(state.captureMessage).toHaveBeenCalledWith(
        "instagram_worker_call_cap_reached",
        expect.objectContaining({ level: "warning" }),
      );
      expect(state.sendAlertEmail).not.toHaveBeenCalled();
    });
  });

  it("a suspended worker account ends the run failed before any Graph call", async () => {
    await inRollback(async (tx) => {
      await startFromCleanSlateWithStaff(tx);
      // Planted: no service suspends the worker account in a test.
      await tx.update(schema.users).set({ suspendedAt: NOW }).where(eq(schema.users.id, WORKER));

      const summary = await runInstagramWorker(tx, NOW);

      expect(summary).toMatchObject({ outcome: "failed", newPosts: 0 });
      expect(state.fetchRecentMedia).not.toHaveBeenCalled();
      expect(state.readPost).not.toHaveBeenCalled();
      expect(state.captureMessage).toHaveBeenCalledWith(
        "instagram_worker_actor_refused",
        expect.objectContaining({ level: "error" }),
      );
      expect(state.sendAlertEmail).not.toHaveBeenCalled();
    });
  });

  it("three empty runs in a row alert once, a fourth sends nothing, and a run that finds a post clears it", async () => {
    await inRollback(async (tx) => {
      await startFromCleanSlateWithStaff(tx);
      const recipients = await listInstagramAlertRecipients(tx);
      const starts = [NOW, afterNow(9), afterNow(24)];

      await runInstagramWorker(tx, starts[0] as Date);
      await runInstagramWorker(tx, starts[1] as Date);
      expect(state.sendAlertEmail).not.toHaveBeenCalled();

      await runInstagramWorker(tx, starts[2] as Date);

      await expectOneEmailPerRecipient(
        tx,
        "Pembaca Instagram 3 kali tidak menemukan postingan baru",
      );
      expect(emailsSent()[0]?.body).toBe(
        `Putaran ${T(NOW)}, ${T(afterNow(9))} dan ${T(afterNow(24))} tidak menemukan postingan baru dari @lomba_mahasiswa, @infolomba, @info_beasiswa dan @info.lomba.beasiswa. Periksa apakah akun itu masih aktif dan token masih berlaku.`,
      );
      expect(await alertCauseOf(tx)).toBe("empty_runs");
      expect(await alertSinceOf(tx)).toEqual(NOW);

      await runInstagramWorker(tx, afterNow(33));
      expect(state.sendAlertEmail).toHaveBeenCalledTimes(recipients.length);

      stageFeeds({ lomba_mahasiswa: [postOf()] });
      state.readPost.mockResolvedValueOnce(recorded("draft_created", "d1"));
      await runInstagramWorker(tx, afterNow(42));
      expect(await alertCauseOf(tx)).toBeNull();
    });
  });

  it("a failed run counts toward the empty streak", async () => {
    await inRollback(async (tx) => {
      await startFromCleanSlateWithStaff(tx);

      await runInstagramWorker(tx, NOW);
      await runInstagramWorker(tx, afterNow(9));
      expect(state.sendAlertEmail).not.toHaveBeenCalled();

      state.fetchRecentMedia.mockRejectedValue(new InstagramGraphError("failed", 500, null));
      const third = await runInstagramWorker(tx, afterNow(24));

      expect(third.outcome).toBe("failed");
      expect(await alertCauseOf(tx)).toBe("empty_runs");
      await expectOneEmailPerRecipient(
        tx,
        "Pembaca Instagram 3 kali tidak menemukan postingan baru",
      );
    });
  });

  it("a run that starts more than 17 hours after the newest run sends the stale alert first, and one at 14 hours and 59 minutes does not", async () => {
    const eighteenWibYesterday = new Date("2026-12-21T11:00:00Z");

    await inRollback(async (tx) => {
      await startFromCleanSlateWithStaff(tx);
      await runInstagramWorker(tx, eighteenWibYesterday);

      await runInstagramWorker(tx, new Date("2026-12-22T01:59:00Z"));

      expect(state.sendAlertEmail).not.toHaveBeenCalled();
      expect(await alertCauseOf(tx)).toBeNull();
    });

    resetSpiesAndSettings();
    await inRollback(async (tx) => {
      await startFromCleanSlateWithStaff(tx);
      await runInstagramWorker(tx, eighteenWibYesterday);
      const newestRunAtEachSend: (Date | null)[] = [];
      state.sendAlertEmail.mockImplementation(async () => {
        newestRunAtEachSend.push(await readNewestRunStartedAt(tx));
      });

      await runInstagramWorker(tx, new Date("2026-12-22T05:00:00Z"));

      await expectOneEmailPerRecipient(tx, "Pembaca Instagram tidak berjalan lebih dari 17 jam");
      expect(emailsSent()[0]?.body).toBe(
        `Putaran terakhir dimulai ${T(eighteenWibYesterday)}. Sejak itu tidak ada putaran baru, jadi draf baru tidak masuk. Periksa layanan worker di Railway. ${adminRepostsLine()}`,
      );
      expect(state.captureMessage).toHaveBeenCalledWith(
        "instagram_worker_stale_run",
        expect.objectContaining({ level: "warning" }),
      );
      expect(newestRunAtEachSend.length).toBeGreaterThan(0);
      expect(
        newestRunAtEachSend.every((at) => at?.getTime() === eighteenWibYesterday.getTime()),
      ).toBe(true);
    });
  });

  it("an unexpected error finishes the run failed and is thrown for the job to report", async () => {
    await inRollback(async (tx) => {
      await startFromCleanSlateWithStaff(tx);
      stageFeeds({ lomba_mahasiswa: [postOf()] });
      const failure = new Error("rusak");
      state.readPost.mockRejectedValueOnce(failure);

      await expect(runInstagramWorker(tx, NOW)).rejects.toBe(failure);

      const [run] = await runRowsOf(tx);
      expect(run?.outcome).toBe("failed");
      expect(run?.finishedAt).not.toBeNull();
    });
  });

  it("a run through the real promo post reading makes one worker draft and keeps the caption and the token out of every row and log line", async () => {
    const suffix = freshPart();
    await inRollback(async (tx) => {
      await startFromCleanSlateWithStaff(tx);
      const promoPost = postOf();
      stageFeeds({ infolomba: [promoPost] });
      state.downloadImage.mockResolvedValue(DOWNLOADED_PNG);
      state.create.mockResolvedValue(replyWithAnswer(answerOf(suffix)));

      const summary = await runInstagramWorker(tx, NOW);

      expect(summary).toMatchObject({ outcome: "completed", newPosts: 1, drafts: 1 });
      const drafts = await tx
        .select()
        .from(schema.competitions)
        .where(eq(schema.competitions.title, judulOf(suffix)));
      expect(drafts).toHaveLength(1);
      expect(drafts[0]?.createdByUserId).toBe(WORKER);
      expect(drafts[0]?.repostOrigin).toBe("instagram_worker");
      const [seen] = await tx
        .select()
        .from(schema.instagramSeenPosts)
        .where(eq(schema.instagramSeenPosts.postId, promoPost.id));
      expect(seen?.outcome).toBe("draft_created");
      const everything = JSON.stringify([await runRowsOf(tx), seen, drafts]);
      expect(everything).not.toContain(SENTINEL);
      expect(everything).not.toContain(TOKEN);
      expect(loggedText()).not.toContain(SENTINEL);
      expect(loggedText()).not.toContain(TOKEN);
    });
  });

  it("counts each outcome of the run in its summary", async () => {
    await inRollback(async (tx) => {
      await startFromCleanSlateWithStaff(tx);
      const [firstPost, secondPost, thirdPost] = [postOf(), postOf(), postOf()];
      stageFeeds({
        lomba_mahasiswa: [firstPost as InstagramMedia],
        infolomba: [secondPost as InstagramMedia],
        info_beasiswa: [thirdPost as InstagramMedia],
      });
      state.downloadImage.mockResolvedValue(DOWNLOADED_PNG);
      const complete = answerOf(freshPart());
      const withoutAudience = {
        ...answerOf(freshPart()),
        cabang: [{ ...answerOf(freshPart()).cabang[0], audience: [] }],
      };
      const watermarked = {
        ...answerOf(freshPart()),
        reading_checks: ["watermark | | | image 1: @infolomba"],
      };
      state.create
        .mockResolvedValueOnce(replyWithAnswer(complete))
        .mockResolvedValueOnce(replyWithAnswer(withoutAudience))
        .mockResolvedValueOnce(replyWithAnswer(watermarked))
        .mockResolvedValueOnce(replyWithAnswer(watermarked));

      const summary = await runInstagramWorker(tx, NOW);

      expect(summary.outcomes).toEqual({ draft_created: 1, below_bar_draft: 1, watermark: 1 });
      expect(summary).toMatchObject({ newPosts: 3, drafts: 2 });
    });
  });

  it("ends a run completed when its one finished reading is a not_lomba post", async () => {
    await inRollback(async (tx) => {
      await startFromCleanSlateWithStaff(tx);
      stageFeeds({ lomba_mahasiswa: [postOf()], infolomba: [postOf()] });
      state.readPost
        .mockResolvedValueOnce(recorded("not_lomba"))
        .mockResolvedValueOnce(recorded("reading_failed"));

      const summary = await runInstagramWorker(tx, NOW);

      expect(summary.outcome).toBe("completed");
      expect(summary.newPosts).toBe(2);
      expect(summary.drafts).toBe(0);
      expect(summary.outcomes).toEqual({ not_lomba: 1, reading_failed: 1 });
    });
  });
});
