// @vitest-environment node

// The daily removal of unused claim documents, run through the retention job against real rows, and
// the age the attach accepts, run through the attach service. Claims are filed and documents are
// attached through the claim services. Storage is replaced where it is imported, so no request leaves
// the test, and the clock is fixed. A row is written directly only for the accounts, for the published
// state of a repost and for a document that appears while the purge runs. Every case runs in a
// transaction that is always rolled back.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const state = vi.hoisted(() => ({
  transaction: null as unknown,
  objects: new Map<string, Date | null>(),
  failingKeys: new Set<string>(),
  onDelete: null as null | ((fileKey: string) => Promise<void>),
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

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => state.transaction ?? actual.getDb() };
});

vi.mock("@/server/storage/r2.client", () => ({
  isR2Available: () => true,
  headObject: async (fileKey: string) => {
    const lastModified = state.objects.get(fileKey);
    if (lastModified === undefined) return null;
    return { sizeBytes: 2000, contentType: "application/pdf", lastModified };
  },
  listObjects: async (prefix: string) =>
    [...state.objects]
      .filter(([fileKey]) => fileKey.startsWith(prefix))
      .map(([key, lastModified]) => ({ key, lastModified })),
  deleteObject: async (fileKey: string) => {
    if (state.failingKeys.has(fileKey)) throw new Error("storage refused the delete");
    state.objects.delete(fileKey);
    await state.onDelete?.(fileKey);
  },
}));

import { logger } from "@/lib/logger";
import {
  processRetentionPurgeJob,
  type RetentionPurgeJob,
} from "@/server/async/jobs/retention-purge";
import { attachClaimDocument, fileRepostClaim } from "@/server/reposts/repost-claim-service";
import { createStaffRepostDraft } from "@/server/reposts/repost-staff-service";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
// More than 7 days after the start date of the purge, so a file can be both old and after it.
const NOW = new Date("2027-02-01T03:00:00.000Z");
// 2027-01-04 00:00 WIB.
const PURGE_START = new Date("2027-01-03T17:00:00.000Z");
const job = { data: { scheduledFor: "0 3 * * *" } } as RetentionPurgeJob;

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
      state.transaction = tx;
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

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  state.transaction = null;
  state.objects.clear();
  state.failingKeys.clear();
  state.onDelete = null;
  for (const spy of Object.values(loggerSpies)) spy.mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

const storeFileAt = (fileKey: string, storedAt: Date | null): string => {
  state.objects.set(fileKey, storedAt);
  return fileKey;
};

const storeFile = (fileKey: string, ageMs: number): string =>
  storeFileAt(fileKey, new Date(NOW.getTime() - ageMs));

type SeededClaim = { claimantUserId: string; competitionId: string; claimId: string };

const newDocumentKey = (claim: SeededClaim): string =>
  `repost-claims/${claim.claimantUserId}/${claim.claimId}/${randomUUID()}.pdf`;

const storeOldDocument = (claim: SeededClaim): string =>
  storeFile(newDocumentKey(claim), 8 * DAY_MS);

// Planted directly: no sign-up path creates a platform_ops account.
const seedUser = async (tx: Database, role: "candidate" | "platform_ops"): Promise<string> => {
  const suffix = randomUUID();
  const [row] = await tx
    .insert(schema.users)
    .values({
      name: `Akun ${suffix}`,
      email: `akun_${suffix}@example.test`,
      username: `akun_${suffix}`,
      role,
      status: "active",
      emailVerified: new Date(),
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row");
  return row.id;
};

// Planted directly: publishing needs a complete repost, and a claim reads only these columns.
const plantStatusPublished = async (tx: Database, competitionId: string): Promise<void> => {
  const part = randomUUID();
  const registrationUrl = `https://lomba.example/daftar/${part}`;
  const originalPostUrl = `https://www.instagram.com/p/${part}/`;
  await tx
    .update(schema.competitions)
    .set({
      status: "published",
      sourcePlatform: "instagram",
      sourceAccount: "@himpunanuji",
      originalPostUrl,
      originalPostUrlKey: originalPostUrl,
      registrationUrl,
      registrationUrlKey: registrationUrl,
      registrationEndAt: new Date(Date.now() + 10 * DAY_MS),
      registrationEndHasTime: false,
    })
    .where(eq(schema.competitions.id, competitionId));
};

const seedClaim = async (tx: Database): Promise<SeededClaim> => {
  const staffId = await seedUser(tx, "platform_ops");
  const claimantUserId = await seedUser(tx, "candidate");
  const title = `Lomba Uji Klaim ${randomUUID()}`;
  const draft = await createStaffRepostDraft(staffId, { title }, tx);
  await plantStatusPublished(tx, draft.id);
  const filed = await fileRepostClaim(
    { userId: claimantUserId },
    draft.id,
    { method: "staff_check", claimAction: "take_down", targetInstitutionId: null },
    tx,
  );
  return { claimantUserId, competitionId: draft.id, claimId: filed.claimId };
};

const attach = (tx: Database, claim: SeededClaim, fileKey: string) =>
  attachClaimDocument(
    { userId: claim.claimantUserId },
    claim.competitionId,
    claim.claimId,
    fileKey,
    tx,
  );

// The file is attached while it is new and then ages, as an attached document does.
const attachOldDocument = async (tx: Database, claim: SeededClaim): Promise<string> => {
  const fileKey = storeFile(newDocumentKey(claim), 0);
  await attach(tx, claim, fileKey);
  return storeFile(fileKey, 8 * DAY_MS);
};

const documentKeysOf = async (tx: Database, claimId: string): Promise<string[]> => {
  const [row] = await tx
    .select({ documentR2Keys: schema.repostClaims.documentR2Keys })
    .from(schema.repostClaims)
    .where(eq(schema.repostClaims.id, claimId));
  if (!row) throw new Error("No claim row");
  return row.documentR2Keys;
};

const claimPurgeOutcome = (): unknown =>
  loggerSpies.info.mock.calls.find(
    ([event]) => event === "retention.purge.claim_documents_completed",
  )?.[1];

const storedKeys = (): string[] => [...state.objects.keys()].sort();

describe.skipIf(skipWithoutDatabase)("the daily removal of unused claim documents", () => {
  it("deletes only the unused file of a known claim that has a time, is over 7 days old and is from the start date on", async () => {
    await inRollback(async (tx) => {
      const claim = await seedClaim(tx);
      const named = await attachOldDocument(tx, claim);
      const young = storeFile(newDocumentKey(claim), 7 * DAY_MS);
      const unknown = storeOldDocument({ ...claim, claimId: randomUUID() });
      const beforeStart = storeFileAt(
        newDocumentKey(claim),
        new Date(PURGE_START.getTime() - DAY_MS),
      );
      const timeless = storeFileAt(newDocumentKey(claim), null);
      const unused = storeOldDocument(claim);

      await processRetentionPurgeJob(job);

      expect(storedKeys()).toEqual([named, young, unknown, beforeStart, timeless].sort());
      expect(state.objects.has(unused)).toBe(false);
      expect(claimPurgeOutcome()).toEqual({
        filesDeleted: 1,
        filesNotDeleted: 0,
        filesUnknown: 1,
        filesKeptFromBeforeStart: 1,
      });
    });
  });

  it("leaves and counts a key that is not one file directly under one claim of its claimant", async () => {
    await inRollback(async (tx) => {
      const claim = await seedClaim(tx);
      const folder = `repost-claims/${claim.claimantUserId}/${claim.claimId}/`;
      const otherUser = storeOldDocument({
        ...claim,
        claimantUserId: await seedUser(tx, "candidate"),
      });
      const nested = storeFile(`${folder}a/b.pdf`, 8 * DAY_MS);
      const tailless = storeFile(folder, 8 * DAY_MS);
      const shallow = storeFile(`repost-claims/${claim.claimantUserId}/b.pdf`, 8 * DAY_MS);

      await processRetentionPurgeJob(job);

      expect(storedKeys()).toEqual([otherUser, nested, tailless, shallow].sort());
      expect(claimPurgeOutcome()).toMatchObject({ filesDeleted: 0, filesUnknown: 4 });
    });
  });

  it("deletes a file stored at the start of 2027-01-04 WIB and keeps one stored a millisecond before", async () => {
    await inRollback(async (tx) => {
      const claim = await seedClaim(tx);
      const atStart = storeFileAt(newDocumentKey(claim), PURGE_START);
      const justBefore = storeFileAt(newDocumentKey(claim), new Date(PURGE_START.getTime() - 1));

      await processRetentionPurgeJob(job);

      expect(storedKeys()).toEqual([justBefore]);
      expect(state.objects.has(atStart)).toBe(false);
    });
  });

  it("checks each file against the claim rows again right before its own delete", async () => {
    await inRollback(async (tx) => {
      const claim = await seedClaim(tx);
      const first = storeOldDocument(claim);
      const second = storeOldDocument(claim);
      // Planted directly: the second file is named while the first one is being deleted.
      state.onDelete = async (fileKey) => {
        if (fileKey !== first) return;
        await tx
          .update(schema.repostClaims)
          .set({ documentR2Keys: [second] })
          .where(eq(schema.repostClaims.id, claim.claimId));
      };

      await processRetentionPurgeJob(job);

      expect(storedKeys()).toEqual([second]);
    });
  });

  it("counts a file it could not delete and goes on", async () => {
    await inRollback(async (tx) => {
      const claim = await seedClaim(tx);
      const stuck = storeOldDocument(claim);
      storeOldDocument(claim);
      state.failingKeys.add(stuck);

      await processRetentionPurgeJob(job);

      expect(claimPurgeOutcome()).toMatchObject({ filesNotDeleted: 1, filesDeleted: 1 });
    });
  });

  it("logs a failed delete and handles the next file", async () => {
    await inRollback(async (tx) => {
      const claim = await seedClaim(tx);
      const stuck = storeOldDocument(claim);
      const next = storeOldDocument(claim);
      state.failingKeys.add(stuck);

      await processRetentionPurgeJob(job);

      expect(storedKeys()).toEqual([stuck]);
      expect(state.objects.has(next)).toBe(false);
      expect(loggerSpies.error).toHaveBeenCalledWith("repost.claim.purge-delete-failed", {
        fileKey: stuck,
        error: "storage refused the delete",
      });
      expect(claimPurgeOutcome()).toMatchObject({ filesDeleted: 1 });
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the age of a claim document at the attach", () => {
  it("refuses a file older than 6 days and writes nothing to the claim", async () => {
    await inRollback(async (tx) => {
      const claim = await seedClaim(tx);
      const fileKey = storeFile(newDocumentKey(claim), 6 * DAY_MS + 1);

      const refusal = await attach(tx, claim, fileKey).catch((error: unknown) => error);

      expect(await documentKeysOf(tx, claim.claimId)).toEqual([]);
      expect(refusal).toMatchObject({
        code: "repost_invalid_value",
        message: "Dokumen ini diunggah lebih dari 6 hari yang lalu. Unggah sekali lagi.",
        details: { fields: ["fileKey"] },
      });
    });
  });

  it.each([
    ["that is exactly 6 days old", new Date(NOW.getTime() - 6 * DAY_MS)],
    ["the storage gives no time for", null],
  ])("attaches a file %s", async (_label, storedAt) => {
    await inRollback(async (tx) => {
      const claim = await seedClaim(tx);
      const fileKey = storeFileAt(newDocumentKey(claim), storedAt);

      await attach(tx, claim, fileKey);

      expect(await documentKeysOf(tx, claim.claimId)).toEqual([fileKey]);
    });
  });
});
