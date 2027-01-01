// @vitest-environment node

// The erase of a takedown requester's email, against real rows. A repost is built through the staff
// routes, a request is stored by the takedown request service and decided by the staff decision
// service, each with the clock the test passes, so a request's age is the age the service wrote. A row
// is written directly only for the accounts and for the two refusals that the database check alone
// answers. Every test runs in a transaction that is rolled back in a finally, and the file asserts
// at the end that no row carrying its marker survived.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, and, count, eq, isNotNull, lt, ne } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { assertSessionRole, type AuthenticatedSession } from "@/server/auth/access-core";
import type { AppRole } from "@/lib/access/roles";
import { findPostgresDriverError } from "@/server/db/postgres-driver-error";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { asSentByRepostForm } from "@/server/testing/repost-cabang-seed";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "platform_ops" as string,
  storedObjects: new Map<string, { sizeBytes: number; contentType: string | null }>(),
}));

// after() needs the request scope of the framework, so its task runs at once here.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => unknown) => void task(),
}));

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
  headObject: async (fileKey: string) => routeState.storedObjects.get(fileKey) ?? null,
  deleteObject: async () => undefined,
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return {
    ...actual,
    getDb: () => routeState.transaction ?? actual.getDb(),
  };
});

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireSessionRole: async (allowedRoles: readonly AppRole[]) => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    const session = {
      user: {
        id: routeState.actorUserId,
        role: routeState.actorRole,
        verifiedRoles: [],
        mfaStatus: "satisfied",
      },
    } as unknown as AuthenticatedSession;
    return assertSessionRole(session, allowedRoles);
  },
}));

import { POST as staffCreateRoute } from "@/app/api/platform-ops/reposts/route";
import { POST as staffPublishRoute } from "@/app/api/platform-ops/reposts/[competitionId]/publish/route";
import { POST as staffImageUploadRoute } from "@/app/api/platform-ops/reposts/[competitionId]/image-upload-url/route";
import { POST as staffAttachImageRoute } from "@/app/api/platform-ops/reposts/[competitionId]/images/route";
import { decideTakedownRequest } from "@/server/reposts/repost-moderation-service";
import { eraseDecidedTakedownRequesterEmails } from "@/server/reposts/repost-takedown-email-erase";
import {
  readTakedownRequestOnLiveRepost,
  storeTakedownRequest,
} from "@/server/reposts/repost-takedown-request-service";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const THIRTY_DAYS_MS = 30 * DAY_MS;
const REQUEST_REASON =
  "Penanda uji hapus email: penyelenggara asli tidak mengizinkan unggahan ulang.";
const MARKER_DOMAIN = "email-erase.contoh.test";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

const countRowsWithRequestReason = async (): Promise<number> => {
  if (!db) return 0;
  const [row] = await db
    .select({ total: count() })
    .from(schema.repostTakedownRequests)
    .where(eq(schema.repostTakedownRequests.reason, REQUEST_REASON));
  return row?.total ?? 0;
};

afterAll(async () => {
  try {
    expect(await countRowsWithRequestReason()).toBe(0);
  } finally {
    await client?.end();
  }
});

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

const inRollback = async (test: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("No test database");
  try {
    await db.transaction(async (tx) => {
      routeState.transaction = tx as unknown as Database;
      await test(tx as unknown as Database);
      (tx as Tx).rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  } finally {
    routeState.transaction = null;
  }
};

beforeEach(() => {
  vi.clearAllMocks();
  routeState.transaction = null;
  routeState.actorUserId = null;
  routeState.actorRole = "platform_ops";
  routeState.storedObjects.clear();
});

const freshPart = (): string => randomUUID().slice(0, 8);

const freshEmail = (label: string): string => `${label}.${freshPart()}@${MARKER_DOMAIN}`;

// Planted directly: the staff account seed.
const seedStaff = async (tx: Database): Promise<string> => {
  const suffix = freshPart();
  const now = new Date();
  const [row] = await tx
    .insert(schema.users)
    .values({
      name: `Nama staf ${suffix}`,
      email: `staf_${suffix}@example.test`,
      username: `staf_${suffix}`,
      role: "platform_ops",
      emailVerified: now,
      candidateVerifiedAt: now,
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No staff row");
  routeState.actorUserId = row.id;
  return row.id;
};

// ── A published repost, written through the staff routes ─────────────────────────────────────

type ReplyBody = {
  repost: { id: string };
  fileKey: string;
};

type Reply = { status: number; body: ReplyBody };

const reply = async (response: Response): Promise<Reply> => ({
  status: response.status,
  body: (await response.json()) as ReplyBody,
});

const jsonRequest = (method: string, body?: unknown) =>
  new Request("http://localhost/api/test", {
    method,
    headers: {
      "content-type": "application/json",
      ...(routeState.actorUserId === null ? {} : { "x-expected-user-id": routeState.actorUserId }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(asSentByRepostForm(body)) }),
  });

const paramsOf = (competitionId: string) => ({ params: Promise.resolve({ competitionId }) });

const futureDate = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

const lombaFields = () => ({
  title: "Lomba Uji Hapus Email",
  organizerDisplayName: "Himpunan Uji",
  organizerWebsiteUrl: "https://himpunan.example",
  sourcePlatform: "instagram",
  sourceAccount: "@himpunanuji",
  originalPostUrl: `https://instagram.com/p/${freshPart()}`,
  contacts: [{ name: "Sari Panitia", phone: "081234567890", roleLabel: "Humas" }],
  categories: [
    {
      title: "Cabang Terbuka",
      registrationEnd: { date: futureDate(3), time: null },
      audience: ["umum"],
      feeState: "not_stated",
      topics: ["olympiad"],
      registrationUrl: `https://lomba.example/daftar/${freshPart()}`,
      location: "online",
      description: "Deskripsi lomba uji.",
    },
  ],
});

const attachImage = async (competitionId: string): Promise<void> => {
  const grant = await reply(
    await staffImageUploadRoute(
      jsonRequest("POST", { mimeType: "image/png", sizeBytes: 2000 }),
      paramsOf(competitionId),
    ),
  );
  expect(grant.status).toBe(201);
  routeState.storedObjects.set(grant.body.fileKey, { sizeBytes: 2000, contentType: "image/png" });
  const attached = await staffAttachImageRoute(
    jsonRequest("POST", { fileKey: grant.body.fileKey }),
    paramsOf(competitionId),
  );
  expect(attached.status).toBe(201);
};

const publishRepost = async (tx: Database): Promise<{ staffId: string; competitionId: string }> => {
  const staffId = await seedStaff(tx);
  const created = await reply(await staffCreateRoute(jsonRequest("POST", lombaFields())));
  expect(created.status).toBe(201);
  const competitionId = created.body.repost.id;
  await attachImage(competitionId);
  const published = await staffPublishRoute(jsonRequest("POST"), paramsOf(competitionId));
  expect(published.status).toBe(200);
  return { staffId, competitionId };
};

// ── Requests, through the services ───────────────────────────────────────────────────────────

const storeRequest = async (
  tx: Database,
  competitionId: string,
  requesterEmail: string,
  createdAt: Date,
): Promise<string> => {
  const parsed = await readTakedownRequestOnLiveRepost(
    competitionId,
    { requesterEmail, reason: REQUEST_REASON, scope: "whole_listing" },
    tx,
  );
  const stored = await storeTakedownRequest(competitionId, parsed, tx, createdAt);
  if (stored.kind !== "accepted") throw new Error("the request was not stored");
  return stored.id;
};

type Decision = { action: "dismiss" } | { action: "take_down"; note: string };

const storeAndDecideRequest = async (
  tx: Database,
  repost: { staffId: string; competitionId: string },
  input: { requesterEmail: string; decidedAt: Date; decision: Decision },
): Promise<string> => {
  const createdAt = new Date(input.decidedAt.getTime() - DAY_MS);
  const requestId = await storeRequest(tx, repost.competitionId, input.requesterEmail, createdAt);
  await decideTakedownRequest(repost.staffId, requestId, input.decision, tx, input.decidedAt);
  return requestId;
};

const requestRowOf = async (tx: Database, requestId: string) => {
  const [row] = await tx
    .select()
    .from(schema.repostTakedownRequests)
    .where(eq(schema.repostTakedownRequests.id, requestId));
  if (!row) throw new Error("No request row");
  return row;
};

// The rows the erase must change in this database, whoever wrote them: the table is read whole.
const countRowsThatQualify = async (tx: Database, now: Date): Promise<number> => {
  const cutoff = new Date(now.getTime() - THIRTY_DAYS_MS);
  const [row] = await tx
    .select({ total: count() })
    .from(schema.repostTakedownRequests)
    .where(
      and(
        isNotNull(schema.repostTakedownRequests.requesterEmail),
        ne(schema.repostTakedownRequests.status, "open"),
        lt(schema.repostTakedownRequests.decidedAt, cutoff),
      ),
    );
  return row?.total ?? 0;
};

const refusalConstraintOf = async (
  tx: Database,
  write: (nested: Database) => Promise<unknown>,
): Promise<string> => {
  try {
    await tx.transaction(async (nested) => {
      await write(nested as unknown as Database);
    });
  } catch (error) {
    const driverError = findPostgresDriverError(error);
    if (!driverError) throw error;
    return driverError.constraint_name ?? "";
  }
  throw new Error("expected the database to refuse this write, but it was accepted");
};

const DISMISS: Decision = { action: "dismiss" };
const TAKE_DOWN: Decision = { action: "take_down", note: "Diturunkan atas permintaan." };

const describeDb = describe.skipIf(skipWithoutDatabase);

describeDb("the erase of a takedown requester's email (real database)", () => {
  it("erases the email of a request decided 30 days and 1 minute ago", async () => {
    await inRollback(async (tx) => {
      const now = new Date();
      const qualifyingBeforeOwnRows = await countRowsThatQualify(tx, now);
      const repost = await publishRepost(tx);
      const decidedAt = new Date(now.getTime() - THIRTY_DAYS_MS - MINUTE_MS);
      const requestId = await storeAndDecideRequest(tx, repost, {
        requesterEmail: freshEmail("tiga-puluh"),
        decidedAt,
        decision: DISMISS,
      });
      const before = await requestRowOf(tx, requestId);

      const erased = await eraseDecidedTakedownRequesterEmails(tx, now);

      expect(erased).toBe(qualifyingBeforeOwnRows + 1);
      const after = await requestRowOf(tx, requestId);
      expect(after.requesterEmail).toBeNull();
      expect(after).toEqual({ ...before, requesterEmail: null });
      expect(before.requesterEmail).not.toBeNull();
      expect(after.reason).toBe(REQUEST_REASON);
      expect(after.status).toBe("dismissed");
      expect(after.decidedByUserId).toBe(repost.staffId);
      expect(after.decidedAt).toEqual(before.decidedAt);
    });
  });

  it("keeps the email of a request decided 29 days and 23 hours ago", async () => {
    await inRollback(async (tx) => {
      const now = new Date();
      const qualifyingBeforeOwnRows = await countRowsThatQualify(tx, now);
      const repost = await publishRepost(tx);
      const email = freshEmail("dua-sembilan");
      const decidedAt = new Date(now.getTime() - 29 * DAY_MS - 23 * HOUR_MS);
      const requestId = await storeAndDecideRequest(tx, repost, {
        requesterEmail: email,
        decidedAt,
        decision: DISMISS,
      });

      const erased = await eraseDecidedTakedownRequesterEmails(tx, now);

      expect(erased).toBe(qualifyingBeforeOwnRows);
      const after = await requestRowOf(tx, requestId);
      expect(after.requesterEmail).toBe(email);
    });
  });

  it("keeps the email of an open request created 60 days ago", async () => {
    await inRollback(async (tx) => {
      const now = new Date();
      const qualifyingBeforeOwnRows = await countRowsThatQualify(tx, now);
      const repost = await publishRepost(tx);
      const email = freshEmail("terbuka");
      const createdAt = new Date(now.getTime() - 60 * DAY_MS);
      const requestId = await storeRequest(tx, repost.competitionId, email, createdAt);

      const erased = await eraseDecidedTakedownRequesterEmails(tx, now);

      expect(erased).toBe(qualifyingBeforeOwnRows);
      const after = await requestRowOf(tx, requestId);
      expect(after.status).toBe("open");
      expect(after.requesterEmail).toBe(email);
    });
  });

  it("erases a dismissed request and a done request alike", async () => {
    await inRollback(async (tx) => {
      const now = new Date();
      const qualifyingBeforeOwnRows = await countRowsThatQualify(tx, now);
      const repost = await publishRepost(tx);
      const decidedAt = new Date(now.getTime() - 40 * DAY_MS);
      const dismissedId = await storeAndDecideRequest(tx, repost, {
        requesterEmail: freshEmail("ditolak"),
        decidedAt,
        decision: DISMISS,
      });
      const doneId = await storeAndDecideRequest(tx, repost, {
        requesterEmail: freshEmail("selesai"),
        decidedAt,
        decision: TAKE_DOWN,
      });
      expect((await requestRowOf(tx, dismissedId)).status).toBe("dismissed");
      expect((await requestRowOf(tx, doneId)).status).toBe("done");

      const erased = await eraseDecidedTakedownRequesterEmails(tx, now);

      expect(erased).toBe(qualifyingBeforeOwnRows + 2);
      expect((await requestRowOf(tx, dismissedId)).requesterEmail).toBeNull();
      expect((await requestRowOf(tx, doneId)).requesterEmail).toBeNull();
    });
  });

  it("a second run changes nothing", async () => {
    await inRollback(async (tx) => {
      const now = new Date();
      const repost = await publishRepost(tx);
      const requestId = await storeAndDecideRequest(tx, repost, {
        requesterEmail: freshEmail("dua-kali"),
        decidedAt: new Date(now.getTime() - 40 * DAY_MS),
        decision: DISMISS,
      });
      await eraseDecidedTakedownRequesterEmails(tx, now);
      const afterFirstRun = await requestRowOf(tx, requestId);
      const qualifyingAfterFirstRun = await countRowsThatQualify(tx, now);

      const secondRun = await eraseDecidedTakedownRequesterEmails(tx, now);

      expect(qualifyingAfterFirstRun).toBe(0);
      expect(secondRun).toBe(qualifyingAfterFirstRun);
      expect(await requestRowOf(tx, requestId)).toEqual(afterFirstRun);
    });
  });

  it("the database refuses an open request with no email", async () => {
    await inRollback(async (tx) => {
      const repost = await publishRepost(tx);

      const constraint = await refusalConstraintOf(tx, (nested) =>
        nested.insert(schema.repostTakedownRequests).values({
          competitionId: repost.competitionId,
          requesterEmail: null,
          reason: REQUEST_REASON,
          scope: "whole_listing",
          status: "open",
        }),
      );

      expect(constraint).toBe("repost_takedown_requests_open_email_chk");
    });
  });

  it("the database refuses a done request with no decision time", async () => {
    await inRollback(async (tx) => {
      const repost = await publishRepost(tx);

      const constraint = await refusalConstraintOf(tx, (nested) =>
        nested.insert(schema.repostTakedownRequests).values({
          competitionId: repost.competitionId,
          requesterEmail: freshEmail("tanpa-waktu"),
          reason: REQUEST_REASON,
          scope: "whole_listing",
          status: "done",
          decidedAt: null,
        }),
      );

      expect(constraint).toBe("repost_takedown_requests_decided_at_chk");
    });
  });

  it("a repeat request after the erase is a new request", async () => {
    await inRollback(async (tx) => {
      const now = new Date();
      const repost = await publishRepost(tx);
      const email = freshEmail("ulang");
      const firstId = await storeAndDecideRequest(tx, repost, {
        requesterEmail: email,
        decidedAt: new Date(now.getTime() - 31 * DAY_MS),
        decision: DISMISS,
      });
      await eraseDecidedTakedownRequesterEmails(tx, now);
      expect((await requestRowOf(tx, firstId)).requesterEmail).toBeNull();

      const repeatId = await storeRequest(tx, repost.competitionId, email, now);

      const rows = await tx
        .select()
        .from(schema.repostTakedownRequests)
        .where(eq(schema.repostTakedownRequests.competitionId, repost.competitionId));
      expect(rows).toHaveLength(2);
      expect(repeatId).not.toBe(firstId);
      const repeat = await requestRowOf(tx, repeatId);
      expect(repeat.status).toBe("open");
      expect(repeat.requesterEmail).toBe(email);
    });
  });
});
