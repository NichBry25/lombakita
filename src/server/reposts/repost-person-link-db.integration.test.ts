// @vitest-environment node

// Which links mark two reposts as the same lomba, through the staff and moderation services against
// real rows. Every test runs in a transaction that is rolled back. A row is written directly only
// for the staff account, and for the publish of a repost, which needs no more than a status here.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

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
  headObject: async () => ({ sizeBytes: 2000, contentType: "image/png" }),
  generatePresignedGetUrl: async (fileKey: string) => `https://r2.test/get/${fileKey}?signed=1`,
  deleteObject: async () => undefined,
}));

import {
  attachCompetitionImage,
  competitionImageKeyPrefix,
} from "@/server/competitions/competition-image-service";
import { decideTakedownRequest } from "@/server/reposts/repost-moderation-service";
import { createStaffRepostDraft, publishStaffRepost } from "@/server/reposts/repost-staff-service";
import { storeTakedownRequest } from "@/server/reposts/repost-takedown-request-service";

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

beforeEach(() => {
  vi.clearAllMocks();
});

const freshPart = (): string => randomUUID().slice(0, 8);

// Planted directly: no sign-up path creates a platform_ops account.
const seedStaff = async (tx: Database): Promise<string> => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.users)
    .values({
      name: `Staf ${suffix}`,
      email: `staf_${suffix}@example.test`,
      username: `staf_${suffix}`,
      role: "platform_ops",
      status: "active",
      emailVerified: new Date(),
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No staff row");
  return row.id;
};

const createDraft = async (tx: Database, staffId: string, signUpLink: string): Promise<string> => {
  const draft = await createStaffRepostDraft(
    staffId,
    {
      title: `Lomba Uji Tautan ${freshPart()}`,
      organizerDisplayName: "Himpunan Uji",
      sourcePlatform: "instagram",
      sourceAccount: "@himpunanuji",
      originalPostUrl: `https://instagram.com/p/${freshPart()}`,
      categories: [
        {
          title: "Cabang Poster",
          registrationEnd: { date: "2027-06-30", time: null },
          submissionDeadline: null,
          audience: ["umum"],
          mode: "individual",
          minTeamSize: null,
          maxTeamSize: null,
          feeState: "free",
          feeBasis: null,
          feeWaves: [],
          prizeTotalAmount: null,
          prizeFirstAmount: null,
          topics: ["design"],
          description: null,
          audienceNotStated: false,
          topicsNotStated: false,
          location: "online",
          registrationUrl: signUpLink,
        },
      ],
    },
    tx,
  );
  await attachCompetitionImage(
    { kind: "staff", userId: staffId },
    draft.id,
    `${competitionImageKeyPrefix(draft.id)}${randomUUID()}.png`,
    tx,
  );
  return draft.id;
};

const createLiveRepost = async (
  tx: Database,
  staffId: string,
  signUpLink: string,
): Promise<string> => {
  const competitionId = await createDraft(tx, staffId, signUpLink);
  await publishStaffRepost(staffId, competitionId, tx);
  return competitionId;
};

const statusOf = async (tx: Database, competitionId: string): Promise<string | undefined> => {
  const [row] = await tx
    .select({ status: schema.competitions.status })
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  return row?.status;
};

// The organiser asks for the removal and staff take the repost down on the request.
const removeForOrganizer = async (
  tx: Database,
  staffId: string,
  competitionId: string,
): Promise<void> => {
  const request = await storeTakedownRequest(
    competitionId,
    {
      requesterEmail: `panitia_${freshPart()}@contoh.test`,
      reason: "Kami tidak mengizinkan unggahan ulang ini.",
      scope: "whole_listing",
      contactId: null,
    },
    tx,
  );
  if (request.kind !== "accepted") throw new Error("The takedown request was not stored");
  await decideTakedownRequest(
    staffId,
    request.id,
    { action: "take_down", note: "Diperiksa staf.", releaseLinks: false },
    tx,
  );
};

const profileLink = (): string => `https://instagram.com/panitia_${freshPart()}`;
const chatLink = (): string => `https://wa.me/62${Date.now()}`;

describe.skipIf(skipWithoutDatabase)("the links that name one lomba, real database", () => {
  it("two reposts with the same profile link both go live", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const link = profileLink();
      const firstId = await createLiveRepost(tx, staffId, link);

      const secondId = await createLiveRepost(tx, staffId, link);

      expect(await statusOf(tx, firstId)).toBe("published");
      expect(await statusOf(tx, secondId)).toBe("published");
    });
  });

  it("a repost with a post link that another live repost holds is still refused", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const link = `https://instagram.com/p/${freshPart()}`;
      await createLiveRepost(tx, staffId, link);

      await expect(createLiveRepost(tx, staffId, link)).rejects.toMatchObject({
        code: "repost_link_exists",
      });
    });
  });

  it("a removed repost with a chat link does not block a new one, and one with a form link does", async () => {
    await inRollback(async (tx) => {
      const staffId = await seedStaff(tx);
      const chat = chatLink();
      const form = `https://lomba.example/daftar/${freshPart()}`;
      await removeForOrganizer(tx, staffId, await createLiveRepost(tx, staffId, chat));
      await removeForOrganizer(tx, staffId, await createLiveRepost(tx, staffId, form));

      const afterChat = await createLiveRepost(tx, staffId, chat);

      expect(await statusOf(tx, afterChat)).toBe("published");
      await expect(createLiveRepost(tx, staffId, form)).rejects.toMatchObject({
        code: "repost_link_removed",
      });
    });
  });
});
